/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em `../src/lib/tarefas/repository.timer.integration.test.ts`.
 *
 * Cobre a Fase 8.4 completa (WorkSchedule global → por espaço):
 * - jornada por userId+space via `getSchedule`/`upsertSchedule` (repositório);
 * - os dois passos do backfill (`backfill-workschedule-space-fase1.ts` e
 *   `-fase2.ts`), que preservam a configuração existente e nunca apagam/
 *   inventam Space pra jornada órfã.
 *
 * As duas partes ficam NO MESMO ARQUIVO de propósito: `backfillFase2()`
 * varre a tabela `WorkSchedule` INTEIRA (correto pra um backfill real de
 * produção), então rodar seus testes num arquivo separado dos testes de
 * `getSchedule`/`upsertSchedule` — que também escrevem na mesma tabela —
 * corre risco de o Vitest executar os dois arquivos em paralelo (workers
 * diferentes, mesmo Postgres) e colidir na constraint única (`userId`,
 * `space`): o backfill lê o conjunto de espaços já existentes de um usuário
 * de 2+ espaços e, entre a leitura e o create, o OUTRO arquivo cria a linha
 * que faltava pro mesmo usuário — TOCTOU real, já observado localmente.
 * Um arquivo só = mesmo worker = execução sequencial por padrão.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- backfill-workschedule-space.integration
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
    getActiveSpace: vi.fn().mockResolvedValue({ id: "marketing" }),
  };
});
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));

import { prisma } from "@backend/lib/prisma";
import type { SpaceId } from "@backend/lib/spaces/config";
import { getSchedule, upsertSchedule } from "@backend/lib/usuarios/repository";
import {
  defaultSchedule,
  DEFAULT_TIMEZONE,
} from "@backend/lib/usuarios/schedule";
import type { ScheduleInput } from "@backend/lib/usuarios/validation";
import {
  startTimerSession,
  stopTimerSession,
} from "@backend/lib/tarefas/repository";
import { backfillFase1 } from "./backfill-workschedule-space-fase1";
import { backfillFase2 } from "./backfill-workschedule-space-fase2";

const TENANT_ID = "leadforge";
const SPACE_A: SpaceId = "marketing";
const SPACE_B: SpaceId = "solar";

const createdUserIds: string[] = [];
const createdTaskIds: string[] = [];

async function createTestUser(spaces: SpaceId[] = [SPACE_A, SPACE_B]) {
  const user = await prisma.user.create({
    data: {
      email: `schedule-${randomUUID()}@example.com`,
      password: "hash-de-teste-nao-real",
      name: "Colaborador de Teste (Jornada)",
      role: "colaborador",
      spaces,
    },
  });
  createdUserIds.push(user.id);
  return user;
}

function scheduleInput(overrides: Partial<ScheduleInput> = {}): ScheduleInput {
  return {
    workDays: [1, 2, 3, 4, 5],
    workStart: "08:00",
    workEnd: "18:00",
    breaks: [],
    autoPause: true,
    autoCloseAtEnd: true,
    weeklyTargetMinutes: null,
    ...overrides,
  };
}

async function createLegacyUser(opts: {
  role: "admin" | "colaborador";
  spaces: SpaceId[];
  scheduleOverrides?: Partial<{
    workDays: number[];
    workStart: string;
    workEnd: string;
    breaks: unknown;
    timezone: string;
    autoPause: boolean;
    autoCloseAtEnd: boolean;
  }>;
}) {
  const user = await prisma.user.create({
    data: {
      email: `backfill-${randomUUID()}@example.com`,
      password: "hash-de-teste-nao-real",
      name: "Usuário legado (pré Fase 8.4)",
      role: opts.role,
      spaces: opts.role === "admin" ? [] : opts.spaces,
    },
  });
  createdUserIds.push(user.id);

  // Simula uma linha GLOBAL pré-Fase-8.4: `space: null` (o schema aceita —
  // é justamente o que o backfill precisa resolver), com uma config
  // claramente não-default pra provar que nada é perdido.
  const schedule = await prisma.workSchedule.create({
    data: {
      userId: user.id,
      space: null,
      workDays: opts.scheduleOverrides?.workDays ?? [1, 3, 5],
      workStart: opts.scheduleOverrides?.workStart ?? "06:15",
      workEnd: opts.scheduleOverrides?.workEnd ?? "15:45",
      breaks: (opts.scheduleOverrides?.breaks ?? [
        { start: "11:00", end: "11:30", label: "Café" },
      ]) as object,
      timezone: opts.scheduleOverrides?.timezone ?? "America/Recife",
      autoPause: opts.scheduleOverrides?.autoPause ?? false,
      autoCloseAtEnd: opts.scheduleOverrides?.autoCloseAtEnd ?? false,
    },
  });

  return { user, schedule };
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

afterEach(async () => {
  const userIds = createdUserIds.splice(0);
  const taskIds = createdTaskIds.splice(0);
  if (taskIds.length) {
    await prisma.taskActiveSession.deleteMany({
      where: { taskId: { in: taskIds } },
    });
    await prisma.taskTimeEntry.deleteMany({
      where: { taskId: { in: taskIds } },
    });
    await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
  }
  if (userIds.length) {
    await prisma.workSchedule.deleteMany({
      where: { userId: { in: userIds } },
    });
    for (const userId of userIds) {
      await prisma.user.delete({ where: { id: userId } }).catch(() => {});
    }
  }
  vi.restoreAllMocks();
});

describe("jornada por espaço — Fase 8.4", () => {
  it("1. mesmo usuário tem jornadas diferentes nos espaços A e B", async () => {
    const user = await createTestUser();

    await upsertSchedule(
      user.id,
      SPACE_A,
      scheduleInput({ workStart: "07:00", workEnd: "16:00" }),
    );
    await upsertSchedule(
      user.id,
      SPACE_B,
      scheduleInput({ workStart: "10:00", workEnd: "20:00" }),
    );

    const a = await getSchedule(user.id, SPACE_A);
    const b = await getSchedule(user.id, SPACE_B);

    expect(a.space).toBe(SPACE_A);
    expect(b.space).toBe(SPACE_B);
    expect(a.workStart).toBe("07:00");
    expect(a.workEnd).toBe("16:00");
    expect(b.workStart).toBe("10:00");
    expect(b.workEnd).toBe("20:00");
  });

  it("2. trocar o espaço ativo devolve a jornada correspondente (simula troca de Space)", async () => {
    const user = await createTestUser();
    await upsertSchedule(
      user.id,
      SPACE_A,
      scheduleInput({ workDays: [1, 2, 3, 4, 5] }),
    );
    await upsertSchedule(
      user.id,
      SPACE_B,
      scheduleInput({ workDays: [1, 2, 3, 4, 5, 6] }),
    );

    // Mesma chamada (getSchedule), só o parâmetro de espaço muda — como o
    // painel faria ao trocar o seletor de espaço.
    const viewedAsA = await getSchedule(user.id, SPACE_A);
    const viewedAsB = await getSchedule(user.id, SPACE_B);

    expect(viewedAsA.workDays).toEqual([1, 2, 3, 4, 5]);
    expect(viewedAsB.workDays).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("3. alterar a jornada do espaço A não muda a jornada do espaço B", async () => {
    const user = await createTestUser();
    await upsertSchedule(
      user.id,
      SPACE_A,
      scheduleInput({ workStart: "08:00" }),
    );
    await upsertSchedule(
      user.id,
      SPACE_B,
      scheduleInput({ workStart: "09:00" }),
    );

    await upsertSchedule(
      user.id,
      SPACE_A,
      scheduleInput({ workStart: "06:30" }),
    );

    const b = await getSchedule(user.id, SPACE_B);
    expect(b.workStart).toBe("09:00"); // intocado

    // upsertSchedule nunca cria/edita uma linha de outro espaço do mesmo
    // usuário — defesa em profundidade além da checagem de valor acima.
    const rows = await prisma.workSchedule.findMany({
      where: { userId: user.id },
    });
    expect(rows).toHaveLength(2);
  });

  it("5. usuário sem configuração naquele espaço recebe o default do espaço, não persistido, e nunca herda de outro espaço", async () => {
    const user = await createTestUser();
    // Configura só o espaço A, com um horário bem diferente do default.
    await upsertSchedule(
      user.id,
      SPACE_A,
      scheduleInput({ workStart: "05:00", workEnd: "14:00" }),
    );

    const b = await getSchedule(user.id, SPACE_B);

    expect(b).toEqual(defaultSchedule(user.id, SPACE_B));
    expect(b.workStart).not.toBe("05:00"); // não herdou do espaço A

    const rowB = await prisma.workSchedule.findUnique({
      where: { userId_space: { userId: user.id, space: SPACE_B } },
    });
    expect(rowB).toBeNull(); // getSchedule não persiste o default
  });

  it("7. timezone é persistido corretamente e preservado quando omitido em updates seguintes", async () => {
    const user = await createTestUser();

    await upsertSchedule(
      user.id,
      SPACE_A,
      scheduleInput({ timezone: "America/Recife" }),
    );
    let a = await getSchedule(user.id, SPACE_A);
    expect(a.timezone).toBe("America/Recife");

    // Update sem informar timezone (schema atual, sem UI de fuso) — não
    // reseta pro default, preserva o já salvo.
    await upsertSchedule(
      user.id,
      SPACE_A,
      scheduleInput({ workStart: "07:30" }), // timezone omitido
    );
    a = await getSchedule(user.id, SPACE_A);
    expect(a.timezone).toBe("America/Recife");
    expect(a.workStart).toBe("07:30");

    // Jornada nova sem timezone informado cai no default documentado.
    await upsertSchedule(user.id, SPACE_B, scheduleInput());
    const b = await getSchedule(user.id, SPACE_B);
    expect(b.timezone).toBe(DEFAULT_TIMEZONE);
  });

  it("cronômetro (start/stop) continua funcionando 24h mesmo com a jornada configurada para nunca estar 'no expediente' (Fase 8.4 não reintroduz bloqueio)", async () => {
    const user = await createTestUser([SPACE_A]);
    // workDays vazio → isWithinWorkWindow() é sempre false pra este usuário,
    // em qualquer horário. Se o timer respeitasse a jornada, start/stop
    // falhariam ou seriam bloqueados agora.
    await upsertSchedule(user.id, SPACE_A, scheduleInput({ workDays: [] }));

    const task = await prisma.task.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE_A,
        title: `Tarefa fora do expediente ${randomUUID()}`,
      },
    });
    createdTaskIds.push(task.id);

    const start = await startTimerSession(task.id, user.id, "HUMAN", SPACE_A);
    expect(start.preempted).toBeNull();
    await sleep(1100);
    const stop = await stopTimerSession(task.id, user.id, SPACE_A);

    expect(stop.stopped).toBe(true);
    expect(stop.seconds).toBeGreaterThan(0);
  });
});

describe("4. migration segura — backfill preserva a configuração existente (Fase 8.4)", () => {
  it("colaborador de 1 espaço só: linha legada é reatribuída ao espaço, config intacta", async () => {
    const { user, schedule } = await createLegacyUser({
      role: "colaborador",
      spaces: ["marketing"],
    });

    const result1 = await backfillFase1();
    expect(result1.reassigned).toBeGreaterThanOrEqual(1);
    expect(result1.orphaned).not.toContain(user.id);

    const row = await prisma.workSchedule.findUnique({
      where: { id: schedule.id },
    });
    expect(row?.space).toBe("marketing");
    // Nada da configuração original mudou — só o `space` foi preenchido.
    expect(row?.workDays).toEqual([1, 3, 5]);
    expect(row?.workStart).toBe("06:15");
    expect(row?.workEnd).toBe("15:45");
    expect(row?.breaks).toEqual([
      { start: "11:00", end: "11:30", label: "Café" },
    ]);
    expect(row?.timezone).toBe("America/Recife");
    expect(row?.autoPause).toBe(false);
    expect(row?.autoCloseAtEnd).toBe(false);

    const result2 = await backfillFase2();
    expect(result2.created).toBe(0); // só 1 espaço — nada pra duplicar

    const rows = await prisma.workSchedule.findMany({
      where: { userId: user.id },
    });
    expect(rows).toHaveLength(1);
  });

  it("colaborador com múltiplos espaços: fase 1 reatribui, fase 2 duplica a MESMA config pros espaços restantes", async () => {
    const { user, schedule } = await createLegacyUser({
      role: "colaborador",
      spaces: ["solar", "marketing"],
      scheduleOverrides: { workStart: "09:30", workEnd: "18:30" },
    });

    await backfillFase1();
    const reassigned = await prisma.workSchedule.findUnique({
      where: { id: schedule.id },
    });
    // targets[0] segue a ordem de User.spaces (["solar","marketing"]).
    expect(reassigned?.space).toBe("solar");

    const result2 = await backfillFase2();
    expect(result2.created).toBeGreaterThanOrEqual(1);

    const rows = await prisma.workSchedule.findMany({
      where: { userId: user.id },
      orderBy: { space: "asc" },
    });
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.space).sort()).toEqual(["marketing", "solar"]);
    // As duas linhas têm a MESMA config (só space/id diferem).
    for (const r of rows) {
      expect(r.workStart).toBe("09:30");
      expect(r.workEnd).toBe("18:30");
      expect(r.timezone).toBe("America/Recife");
      expect(r.autoPause).toBe(false);
      expect(r.autoCloseAtEnd).toBe(false);
    }
  });

  it("admin: spaces=[] por design (vê todos) → reatribuído ao primeiro espaço e duplicado pros demais", async () => {
    const { user, schedule } = await createLegacyUser({
      role: "admin",
      spaces: [],
    });

    await backfillFase1();
    const reassigned = await prisma.workSchedule.findUnique({
      where: { id: schedule.id },
    });
    expect(reassigned?.space).toBe("marketing"); // SPACE_IDS[0]

    await backfillFase2();
    const rows = await prisma.workSchedule.findMany({
      where: { userId: user.id },
    });
    expect(rows).toHaveLength(4); // um por espaço existente
    expect(rows.map((r) => r.space).sort()).toEqual([
      "marketing",
      "myfamily",
      "particular",
      "solar",
    ]);
  });

  it("colaborador SEM nenhum espaço liberado: jornada NÃO é apagada nem recebe espaço inventado — fica reportada e inerte", async () => {
    const { user, schedule } = await createLegacyUser({
      role: "colaborador",
      spaces: [],
    });

    const result1 = await backfillFase1();
    expect(result1.orphaned.some((o) => o.startsWith(user.id))).toBe(true);

    const row = await prisma.workSchedule.findUnique({
      where: { id: schedule.id },
    });
    expect(row).not.toBeNull(); // não apagada
    expect(row?.space).toBeNull(); // não inventou espaço
    // Config original preservada intacta mesmo órfã.
    expect(row?.workStart).toBe("06:15");

    // Idempotente: rodar de novo não muda nada (mesmo resultado).
    const result1b = await backfillFase1();
    expect(result1b.orphaned.some((o) => o.startsWith(user.id))).toBe(true);
    const rowAgain = await prisma.workSchedule.findUnique({
      where: { id: schedule.id },
    });
    expect(rowAgain?.space).toBeNull();

    // Fase 2 não cria nada pra este usuário (nunca teve `space` preenchido).
    const result2 = await backfillFase2();
    const rows = await prisma.workSchedule.findMany({
      where: { userId: user.id },
    });
    expect(rows).toHaveLength(1);
    void result2;
  });
});
