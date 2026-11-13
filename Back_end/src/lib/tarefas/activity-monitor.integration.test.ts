/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção deliberada dos demais `*.integration.test.ts` do projeto
 * (concorrência/estado real de banco não dá pra provar com mock de Prisma).
 *
 * Cobre a Fase 10 (monitor de "usuário em jornada sem atividade"):
 * detecção via WorkSchedule+TaskActiveSession (nunca browser aberto),
 * tolerância por Space, estado anti-spam IDLE→REMINDED→ACTIVE
 * (UserActivityAlert), varredura por Space/usuário isolada a falhas, e
 * timezone diferente do servidor.
 *
 * `evaluateUserActivity` é testado direto (não só via runActivityMonitorSweep)
 * pra não depender de quantos outros usuários/Spaces existem no Postgres
 * compartilhado de dev — cada teste cria seu próprio usuário e consulta só o
 * estado dele. runActivityMonitorSweep é testado à parte, focado em
 * orquestração (isolamento de falha, múltiplos Spaces), não em contagens
 * absolutas do dataset inteiro.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- activity-monitor.integration
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

// activity-monitor.ts importa (via lib/usuarios/repository) spaces/server,
// que puxa next/headers + @/auth — server-only, quebra a resolução do
// next-auth fora do runtime de requisição do Next.js (mesmo problema
// documentado em repository.accept.integration.test.ts/propostas). auth()
// nunca é chamado de fato aqui: getSchedule/evaluateUserActivity sempre
// recebem `space` explícito, nunca via cookie.
vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import type { SpaceId } from "@backend/lib/spaces/config";
import type { TimeExecutor } from "@prisma/client";
import {
  evaluateUserActivity,
  getActivityMonitorSettings,
  upsertActivityMonitorSettings,
  usersWithSpaceAccess,
  DEFAULT_TOLERANCE_MINUTES,
  buildActivityMissingWindowKey,
  emitActivityMissing,
} from "./activity-monitor";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "marketing";
const OTHER_SPACE: SpaceId = "solar";

const createdUserIds: string[] = [];
const createdTaskIds: string[] = [];

/** Segunda-feira fixa em America/Sao_Paulo (UTC-3, sem horário de verão desde
 *  2019 — offset fixo, seguro de hardcodar), mesma técnica de
 *  classify-hours.test.ts: só `Date.UTC`, nunca o construtor local. */
function spInstant(hh: number, mm: number, dayOffset = 0): Date {
  // 2026-03-02 é segunda-feira.
  return new Date(Date.UTC(2026, 2, 2 + dayOffset, hh + 3, mm, 0));
}
const SATURDAY = (hh: number, mm: number) => spInstant(hh, mm, 5); // 2026-03-07
const SUNDAY = (hh: number, mm: number) => spInstant(hh, mm, -1); // 2026-03-01

async function createTestUser(
  spaces: SpaceId[] = [SPACE],
  kind: "HUMAN" | "AI" = "HUMAN",
  /** O default de produção é OFF; estes testes exercitam o aviso LIGADO. */
  wantsAlert = true,
) {
  const user = await prisma.user.create({
    data: {
      email: `activity-${randomUUID()}@example.com`,
      password: "hash-de-teste-nao-real",
      name: "Colaborador de teste (Fase 10)",
      role: "colaborador",
      kind,
      spaces,
      active: true,
    },
  });
  createdUserIds.push(user.id);
  if (wantsAlert) {
    await prisma.userNotificationPreference.create({
      data: {
        tenantId: TENANT_ID,
        userId: user.id,
        type: "task.activity_missing",
        enabled: true,
      },
    });
  }
  return user;
}

async function setSchedule(
  userId: string,
  space: SpaceId,
  overrides: {
    timezone?: string;
    workDays?: number[];
    workStart?: string;
    workEnd?: string;
    breaks?: { start: string; end: string; label: string }[];
  } = {},
) {
  const data = {
    timezone: overrides.timezone ?? "America/Sao_Paulo",
    workDays: overrides.workDays ?? [1, 2, 3, 4, 5],
    workStart: overrides.workStart ?? "08:00",
    workEnd: overrides.workEnd ?? "18:00",
    breaks: overrides.breaks ?? [],
    autoPause: false,
    autoCloseAtEnd: true,
  };
  await prisma.workSchedule.upsert({
    where: { userId_space: { userId, space } },
    create: { userId, space, ...data },
    update: data,
  });
}

async function startSession(
  userId: string,
  space: SpaceId,
  executor: TimeExecutor = "HUMAN",
) {
  const task = await prisma.task.create({
    data: {
      tenantId: TENANT_ID,
      space,
      title: `Tarefa de teste (Fase 10) ${randomUUID()}`,
    },
  });
  createdTaskIds.push(task.id);
  await prisma.taskActiveSession.create({
    data: {
      tenantId: TENANT_ID,
      space,
      taskId: task.id,
      userId,
      executor,
      startedAt: new Date(),
    },
  });
}

async function getAlert(userId: string, space: SpaceId) {
  return prisma.userActivityAlert.findUnique({
    where: { tenantId_userId_space: { tenantId: TENANT_ID, userId, space } },
  });
}

/** Notificações do usuário no Space, mais nova primeiro — usado pelos testes
 *  da Fase 11 (Central de Notificações) pra checar o que `evaluateUserActivity`
 *  de fato persistiu (não só o retorno/estado do UserActivityAlert). */
async function getNotifications(userId: string, space: SpaceId) {
  return prisma.notification.findMany({
    where: { userId, space },
    orderBy: { createdAt: "desc" },
  });
}

afterEach(async () => {
  const userIds = createdUserIds.splice(0);
  const taskIds = createdTaskIds.splice(0);
  if (userIds.length) {
    // Notification tem onDelete: Cascade em User, mas apaga explícito aqui
    // (mesma disciplina defensiva das outras tabelas desta lista) — não
    // depende só do cascade pra garantir que o Postgres de dev fica limpo.
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.userActivityAlert.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.taskActiveSession.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.workSchedule.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
  if (taskIds.length) {
    await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
  }
  vi.restoreAllMocks();
  vi.resetModules();
});

describe("evaluateUserActivity — regras de detecção (Fase 10)", () => {
  it("1. dentro da jornada + timer HUMAN ativo → ACTIVE, sem gravar alerta", async () => {
    const user = await createTestUser();
    await setSchedule(user.id, SPACE);
    await startSession(user.id, SPACE, "HUMAN");

    const status = await evaluateUserActivity(
      user.id,
      SPACE,
      15,
      spInstant(10, 0),
    );

    expect(status).toBe("ACTIVE");
    expect(await getAlert(user.id, SPACE)).toBeNull();
  });

  it("2. dentro da jornada, sem timer, antes da tolerância → ACTIVE (não alerta), mas já registra a 1ª detecção", async () => {
    const user = await createTestUser();
    await setSchedule(user.id, SPACE);

    const now = spInstant(10, 0);
    const status = await evaluateUserActivity(user.id, SPACE, 15, now);

    expect(status).toBe("ACTIVE");
    const alert = await getAlert(user.id, SPACE);
    expect(alert).not.toBeNull();
    expect(alert!.idleSince.toISOString()).toBe(now.toISOString());
    expect(alert!.remindedAt).toBeNull();
  });

  it("3. tolerância excedida → IDLE (evento preparado, remindedAt gravado)", async () => {
    const user = await createTestUser();
    await setSchedule(user.id, SPACE);

    const t0 = spInstant(10, 0);
    await evaluateUserActivity(user.id, SPACE, 15, t0); // 1ª detecção

    const t1 = spInstant(10, 16); // 16min depois — excede tolerância de 15
    const status = await evaluateUserActivity(user.id, SPACE, 15, t1);

    expect(status).toBe("IDLE");
    const alert = await getAlert(user.id, SPACE);
    expect(alert!.idleSince.toISOString()).toBe(t0.toISOString()); // nunca sobrescrita
    expect(alert!.remindedAt?.toISOString()).toBe(t1.toISOString());
  });

  it("4. fora da jornada (antes do início) → ACTIVE, ignorado", async () => {
    const user = await createTestUser();
    await setSchedule(user.id, SPACE); // 08:00-18:00

    const status = await evaluateUserActivity(
      user.id,
      SPACE,
      15,
      spInstant(6, 0),
    );

    expect(status).toBe("ACTIVE");
    expect(await getAlert(user.id, SPACE)).toBeNull();
  });

  it("5. durante o break configurado → ACTIVE, ignorado", async () => {
    const user = await createTestUser();
    await setSchedule(user.id, SPACE, {
      breaks: [{ start: "12:00", end: "13:00", label: "Almoço" }],
    });

    const status = await evaluateUserActivity(
      user.id,
      SPACE,
      15,
      spInstant(12, 30),
    );

    expect(status).toBe("ACTIVE");
    expect(await getAlert(user.id, SPACE)).toBeNull();
  });

  it("6. dia não útil (sábado) → ACTIVE, ignorado", async () => {
    const user = await createTestUser();
    await setSchedule(user.id, SPACE); // seg-sex

    const status = await evaluateUserActivity(
      user.id,
      SPACE,
      15,
      SATURDAY(10, 0),
    );

    expect(status).toBe("ACTIVE");
    expect(await getAlert(user.id, SPACE)).toBeNull();
  });

  it("7. timer AI ativo sem HUMAN → continua contando como sem atividade humana", async () => {
    const user = await createTestUser();
    await setSchedule(user.id, SPACE);
    await startSession(user.id, SPACE, "AI");

    const t0 = spInstant(10, 0);
    const status0 = await evaluateUserActivity(user.id, SPACE, 15, t0);
    expect(status0).toBe("ACTIVE"); // ainda dentro da tolerância, mas alerta já nasce

    const alertAfterFirst = await getAlert(user.id, SPACE);
    expect(alertAfterFirst).not.toBeNull(); // AI não limpou/impediu a detecção

    const t1 = spInstant(10, 16);
    const status1 = await evaluateUserActivity(user.id, SPACE, 15, t1);
    expect(status1).toBe("IDLE"); // AI sozinho nunca vira ACTIVE
  });

  it("8. iniciar HUMAN limpa/recupera o estado (REMINDED → ACTIVE)", async () => {
    const user = await createTestUser();
    await setSchedule(user.id, SPACE);

    const t0 = spInstant(10, 0);
    await evaluateUserActivity(user.id, SPACE, 15, t0);
    const t1 = spInstant(10, 16);
    expect(await evaluateUserActivity(user.id, SPACE, 15, t1)).toBe("IDLE");
    expect((await getAlert(user.id, SPACE))?.remindedAt).not.toBeNull();

    // Volta a trabalhar.
    await startSession(user.id, SPACE, "HUMAN");
    const t2 = spInstant(10, 20);
    const status = await evaluateUserActivity(user.id, SPACE, 15, t2);

    expect(status).toBe("ACTIVE");
    expect(await getAlert(user.id, SPACE)).toBeNull(); // estado apagado
  });

  it("9. varredura repetida não gera spam — 2ª vez além da tolerância só confirma REMINDED, não regrava remindedAt", async () => {
    const user = await createTestUser();
    await setSchedule(user.id, SPACE);

    const t0 = spInstant(10, 0);
    await evaluateUserActivity(user.id, SPACE, 15, t0);
    const t1 = spInstant(10, 16);
    expect(await evaluateUserActivity(user.id, SPACE, 15, t1)).toBe("IDLE");
    const remindedAtFirst = (await getAlert(
      user.id,
      SPACE,
    ))!.remindedAt!.getTime();

    const t2 = spInstant(10, 45); // bem mais tarde, ainda sem timer
    expect(await evaluateUserActivity(user.id, SPACE, 15, t2)).toBe("REMINDED");
    const remindedAtSecond = (await getAlert(
      user.id,
      SPACE,
    ))!.remindedAt!.getTime();

    expect(remindedAtSecond).toBe(remindedAtFirst); // nunca reescrito
  });

  it("10. Spaces independentes — mesmo usuário, jornadas diferentes, alertas isolados por Space", async () => {
    const user = await createTestUser([SPACE, OTHER_SPACE]);
    await setSchedule(user.id, SPACE, { workStart: "08:00", workEnd: "18:00" });
    // No OTHER_SPACE a jornada é só de manhã — o mesmo instante (10:00) cai
    // dentro dela também, mas com uma jornada DIFERENTE e configurada à parte.
    await setSchedule(user.id, OTHER_SPACE, {
      workStart: "09:00",
      workEnd: "12:00",
    });

    const t0 = spInstant(10, 0);
    await evaluateUserActivity(user.id, SPACE, 15, t0);
    await evaluateUserActivity(user.id, OTHER_SPACE, 15, t0);

    const t1 = spInstant(10, 16);
    // SPACE: ainda dentro da janela (08-18) → tolerância excedida → IDLE.
    expect(await evaluateUserActivity(user.id, SPACE, 15, t1)).toBe("IDLE");
    // OTHER_SPACE: já passou das 12:00? Não, 10:16 ainda está dentro de
    // 09:00-12:00 — também IDLE, mas é um alerta SEPARADO.
    expect(await evaluateUserActivity(user.id, OTHER_SPACE, 15, t1)).toBe(
      "IDLE",
    );

    const alertMain = await getAlert(user.id, SPACE);
    const alertOther = await getAlert(user.id, OTHER_SPACE);
    expect(alertMain).not.toBeNull();
    expect(alertOther).not.toBeNull();
    expect(alertMain!.id).not.toBe(alertOther!.id); // linhas independentes

    // Resolver um não resolve o outro.
    await startSession(user.id, SPACE, "HUMAN");
    expect(
      await evaluateUserActivity(user.id, SPACE, 15, spInstant(10, 20)),
    ).toBe("ACTIVE");
    expect(await getAlert(user.id, SPACE)).toBeNull();
    expect(await getAlert(user.id, OTHER_SPACE)).not.toBeNull(); // continua IDLE/REMINDED
  });

  it("11. timezone diferente do servidor: America/Sao_Paulo classificado corretamente independente do TZ do processo", async () => {
    const user = await createTestUser();
    await setSchedule(user.id, SPACE); // America/Sao_Paulo, 08:00-18:00

    const originalTz = process.env.TZ;
    try {
      process.env.TZ = "Pacific/Kiritimati"; // fuso oposto extremo (UTC+14)
      const insideStatus = await evaluateUserActivity(
        user.id,
        SPACE,
        15,
        spInstant(10, 0),
      );
      expect(insideStatus).toBe("ACTIVE"); // dentro da janela, ainda sob tolerância

      const outsideStatus = await evaluateUserActivity(
        user.id,
        SPACE,
        15,
        spInstant(20, 0), // 20:00 em SP — fora do expediente
      );
      expect(outsideStatus).toBe("ACTIVE"); // fora da jornada = sempre ACTIVE/ignorado
      expect(await getAlert(user.id, SPACE)).toBeNull(); // limpo por estar fora da janela
    } finally {
      process.env.TZ = originalTz;
    }
  });
});

describe("getActivityMonitorSettings / upsertActivityMonitorSettings (Fase 10)", () => {
  afterEach(async () => {
    await prisma.activityMonitorSettings
      .deleteMany({ where: { tenantId: TENANT_ID, space: SPACE } })
      .catch(() => {});
  });

  it("sem configuração salva, usa o default (15min)", async () => {
    const config = await getActivityMonitorSettings(SPACE);
    expect(config.toleranceMinutes).toBe(DEFAULT_TOLERANCE_MINUTES);
    expect(DEFAULT_TOLERANCE_MINUTES).toBe(15);
  });

  it("upsert persiste e getActivityMonitorSettings reflete o valor salvo", async () => {
    await upsertActivityMonitorSettings(SPACE, 30);
    const config = await getActivityMonitorSettings(SPACE);
    expect(config.toleranceMinutes).toBe(30);
  });
});

describe("usersWithSpaceAccess — quem o monitor avalia", () => {
  it("conta de IA não tem jornada: fica fora do alerta de ociosidade e da meta semanal", async () => {
    const humano = await createTestUser();
    const ia = await createTestUser([SPACE], "AI");

    const ids = (await usersWithSpaceAccess(SPACE)).map((u) => u.id);

    expect(ids).toContain(humano.id);
    expect(ids).not.toContain(ia.id);
  });
});

describe("runActivityMonitorSweep — orquestração (Fase 10)", () => {
  afterEach(async () => {
    await prisma.activityMonitorSettings
      .deleteMany({
        where: { tenantId: TENANT_ID, space: { in: [SPACE, OTHER_SPACE] } },
      })
      .catch(() => {});
  });

  it("12. falha isolada de 1 usuário não interrompe o lote — os demais continuam sendo contados", async () => {
    // runActivityMonitorSweep varre TODOS os usuários ativos com acesso a
    // CADA Space real (SPACE_IDS) — rodar num instante comum (dia de semana,
    // horário comercial) escreveria UserActivityAlert pra usuários REAIS do
    // Postgres compartilhado de dev, fora do controle deste teste. Em vez
    // disso, o teste roda num DOMINGO: qualquer WorkSchedule real (ou o
    // default Seg-Sex) cai em "off-day" e nunca grava nada — só os DOIS
    // usuários deste teste, deliberadamente configurados pra trabalhar aos
    // domingos (workDays: [0]), de fato passam pela avaliação.
    const healthyUser = await createTestUser();
    await setSchedule(healthyUser.id, SPACE, { workDays: [0] });
    await startSession(healthyUser.id, SPACE, "HUMAN");

    const brokenUser = await createTestUser();
    await setSchedule(brokenUser.id, SPACE, { workDays: [0] });
    // Força uma falha de verdade SÓ pro id dele — os demais usuários (real
    // ou fixture) continuam passando pelo getSchedule de verdade.
    vi.doMock("@backend/lib/usuarios/repository", async (importOriginal) => {
      const actual =
        await importOriginal<
          typeof import("@backend/lib/usuarios/repository")
        >();
      return {
        ...actual,
        getSchedule: vi.fn(async (userId: string, space: SpaceId) => {
          if (userId === brokenUser.id) {
            throw new Error("falha simulada ao ler WorkSchedule");
          }
          return actual.getSchedule(userId, space);
        }),
      };
    });
    const { runActivityMonitorSweep: sweepWithMock } = await import(
      "./activity-monitor"
    );

    const result = await sweepWithMock(SUNDAY(10, 0));

    expect(result.errors.some((e) => e.includes(brokenUser.id))).toBe(true);
    // O usuário saudável (com timer HUMAN ativo) foi avaliado normalmente
    // apesar da falha do outro — nunca virou erro nem foi pulado.
    expect(await getAlert(healthyUser.id, SPACE)).toBeNull();
    expect(result.checked).toBeGreaterThanOrEqual(2);
  });
});

describe("Central de Notificações — emitActivityMissingEvent (Fase 11)", () => {
  it("tolerância excedida cria exatamente 1 Notification, com dedupKey determinístico e sem PII", async () => {
    const user = await createTestUser();
    await setSchedule(user.id, SPACE);

    const t0 = spInstant(10, 0);
    await evaluateUserActivity(user.id, SPACE, 15, t0); // 1ª detecção
    const t1 = spInstant(10, 16); // 16min depois — excede tolerância de 15
    expect(await evaluateUserActivity(user.id, SPACE, 15, t1)).toBe("IDLE");

    const notifications = await getNotifications(user.id, SPACE);
    expect(notifications).toHaveLength(1);
    const n = notifications[0];
    expect(n.type).toBe("task.activity_missing");
    expect(n.title).toBe("Sem atividade registrada");
    expect(n.message).toContain("16 minutos");
    expect(n.readAt).toBeNull();
    expect(n.entityType).toBeNull();
    expect(n.entityId).toBeNull();
    // Só número + timestamp da ausência (pra Fase 13 revalidar antes de
    // escalar por e-mail) — nada de nome/e-mail/telefone.
    expect(n.metadata).toEqual({
      minutesIdle: 16,
      idleSince: t0.toISOString(),
      spaces: [SPACE],
    });
    // Chave POR USUÁRIO e janela de 4 h — nunca por espaço.
    expect(n.dedupKey).toBe(buildActivityMissingWindowKey(user.id, t1));
  });

  it("varredura repetida (REMINDED) não cria uma segunda Notification — nunca spam", async () => {
    const user = await createTestUser();
    await setSchedule(user.id, SPACE);

    const t0 = spInstant(10, 0);
    await evaluateUserActivity(user.id, SPACE, 15, t0);
    const t1 = spInstant(10, 16);
    expect(await evaluateUserActivity(user.id, SPACE, 15, t1)).toBe("IDLE");
    const t2 = spInstant(10, 45); // bem mais tarde, ainda sem timer
    expect(await evaluateUserActivity(user.id, SPACE, 15, t2)).toBe("REMINDED");

    expect(await getNotifications(user.id, SPACE)).toHaveLength(1);
  });

  it("falha ao persistir a notificação não marca remindedAt — e um retry posterior funciona", async () => {
    const user = await createTestUser();
    await setSchedule(user.id, SPACE);

    const t0 = spInstant(10, 0);
    await evaluateUserActivity(user.id, SPACE, 15, t0); // 1ª detecção

    // Força createNotificationIfAbsent a falhar SÓ nesta tentativa — simula
    // uma falha técnica real ao persistir (ex.: banco fora do ar por um instante).
    vi.doMock("@backend/lib/notificacoes/repository", () => ({
      createNotificationIfAbsent: vi.fn(async () => {
        throw new Error("falha simulada ao persistir notificação");
      }),
    }));
    const { evaluateUserActivity: evaluateWithFailingNotify } = await import(
      "./activity-monitor"
    );

    const t1 = spInstant(10, 16); // excede a tolerância
    const statusOnFailure = await evaluateWithFailingNotify(
      user.id,
      SPACE,
      15,
      t1,
    );

    // A transação inteira desfez: nem a notificação nem remindedAt foram
    // gravados — o alerta continua exatamente como após a 1ª detecção.
    expect(statusOnFailure).toBe("IDLE");
    expect(await getNotifications(user.id, SPACE)).toHaveLength(0);
    const alertAfterFailure = await getAlert(user.id, SPACE);
    expect(alertAfterFailure!.remindedAt).toBeNull();
    expect(alertAfterFailure!.idleSince.toISOString()).toBe(t0.toISOString());

    // Retry: sem o mock, a próxima varredura consegue persistir de verdade.
    vi.doUnmock("@backend/lib/notificacoes/repository");
    vi.resetModules();
    const { evaluateUserActivity: evaluateRetry } = await import(
      "./activity-monitor"
    );

    const t2 = spInstant(10, 20);
    const statusOnRetry = await evaluateRetry(user.id, SPACE, 15, t2);

    expect(statusOnRetry).toBe("IDLE");
    const alertAfterRetry = await getAlert(user.id, SPACE);
    expect(alertAfterRetry!.remindedAt?.toISOString()).toBe(t2.toISOString());
    // idleSince nunca muda (é sempre a 1ª detecção) — só remindedAt avança.
    expect(alertAfterRetry!.idleSince.toISOString()).toBe(t0.toISOString());

    const notifications = await getNotifications(user.id, SPACE);
    expect(notifications).toHaveLength(1); // não perdeu nem duplicou o alerta
    expect(notifications[0].dedupKey).toBe(
      buildActivityMissingWindowKey(user.id, t2),
    );
  });

  it("Bug-027: aviso da janela já registrado → SILENCED, sem 2º aviso, sem remindedAt e sem erro no banco", async () => {
    const user = await createTestUser();
    const now = spInstant(10, 16);
    const idleSince = spInstant(10, 0);
    const dedupKey = buildActivityMissingWindowKey(user.id, now);

    // Outro worker já gravou o aviso desta janela. `createdAt` antigo deixa a
    // linha fora do "silêncio de 4 h", para a colisão acontecer de fato no
    // índice único `(tenantId, dedupKey)`.
    await prisma.notification.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        userId: user.id,
        type: "task.activity_missing",
        title: "Sem atividade registrada",
        message: "Aviso gravado por outro worker.",
        dedupKey,
        createdAt: new Date(now.getTime() - 5 * 60 * 60 * 1000),
      },
    });

    const spies = (["error", "log", "warn"] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => {}),
    );
    try {
      const outcome = await emitActivityMissing(
        user.id,
        [{ space: SPACE, idleSince, minutesIdle: 16 }],
        now,
        { enabled: true },
      );
      const prismaErrors = spies
        .flatMap((s) => s.mock.calls)
        .filter((args) =>
          args.some((a) => String(a).includes("Unique constraint")),
        );
      expect(outcome).toBe("SILENCED");
      expect(prismaErrors).toEqual([]);
    } finally {
      for (const s of spies) s.mockRestore();
    }
    const notifications = await getNotifications(user.id, SPACE);
    expect(notifications).toHaveLength(1);
    expect(notifications[0].message).toBe("Aviso gravado por outro worker.");
    // Mesmo efeito do caminho P2002 de antes: nada marcado como lembrado.
    expect(await getAlert(user.id, SPACE)).toBeNull();
  });
});
