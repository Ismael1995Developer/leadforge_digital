/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em `../tarefas/repository.timer.integration.test.ts`.
 *
 * Cobre a agregação de hora normal × hora extra × não classificado
 * (Fase 8.5) em `getJornada` — item de teste obrigatório #12: registros
 * HUMAN históricos/manuais com `regularSeconds`/`overtimeSeconds` nulos
 * aparecem como "não classificado", nunca escondidos nem recalculados com a
 * WorkSchedule atual.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- jornada/repository.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
  };
});

import { prisma } from "@backend/lib/prisma";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { dayKeyInZone } from "@backend/lib/usuarios/classify-hours";
import { DEFAULT_TIMEZONE } from "@backend/lib/usuarios/schedule";
import { getJornada } from "./repository";

/**
 * "Hoje" no fuso PADRÃO usado pelos testes (America/Sao_Paulo — o default de
 * WorkSchedule quando nenhuma é configurada), NUNCA o fuso do HOST rodando o
 * teste. CI roda em UTC; usar `new Date().getFullYear()/...` (hora local do
 * processo) faz "hoje" divergir do dia BRT das 21h a 23h59 BRT (00h-02h59
 * UTC) — a entry cai num dia, a janela pedida é o outro, e o teste falha por
 * pura coincidência de horário (foi o que quebrou o CI: ver commit de fix).
 */
function todayStrIn(timezone: string): string {
  return dayKeyInZone(new Date(), timezone);
}

// `afterEach` abaixo chama `vi.restoreAllMocks()` — que também limpa a
// resolução de um `vi.fn()` puro (não criado via `vi.spyOn`), não só spies.
// Sem rearmar aqui, o 2º teste em diante (Fase 9.1: qualquer um que dispare
// `getSchedule` dentro de `getJornada`) recebe `space: undefined` do mock
// zerado e quebra a chave composta `userId_space` do WorkSchedule.
beforeEach(() => {
  vi.mocked(getActiveSpaceId).mockResolvedValue("marketing");
});

const TENANT_ID = "leadforge";
const SPACE = "marketing";
const DAY = "2026-03-10"; // dentro do intervalo consultado em todos os testes
const NEXT_DAY = "2026-03-11";

const createdTaskIds: string[] = [];
const createdUserIds: string[] = [];

async function createTestTask() {
  const task = await prisma.task.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Tarefa jornada ${randomUUID()}`,
    },
  });
  createdTaskIds.push(task.id);
  return task;
}

async function createTestUser(name: string) {
  const user = await prisma.user.create({
    data: {
      email: `jornada-${randomUUID()}@example.com`,
      password: "hash-de-teste-nao-real",
      name,
      role: "colaborador",
      spaces: ["marketing"],
    },
  });
  createdUserIds.push(user.id);
  return user;
}

interface EntryOverrides {
  executor?: "HUMAN" | "AI" | "SYSTEM" | "MONITORING";
  regularSeconds?: number | null;
  overtimeSeconds?: number | null;
}

function entryData(taskId: string, overrides: EntryOverrides = {}) {
  const startedAt = new Date(`${DAY}T09:00:00.000Z`);
  const endedAt = new Date(`${DAY}T10:00:00.000Z`); // 1h = 3600s
  return {
    tenantId: TENANT_ID,
    space: SPACE,
    taskId,
    executor: overrides.executor ?? "HUMAN",
    seconds: 3600,
    startedAt,
    endedAt,
    regularSeconds: overrides.regularSeconds,
    overtimeSeconds: overrides.overtimeSeconds,
  };
}

afterEach(async () => {
  const taskIds = createdTaskIds.splice(0);
  if (taskIds.length) {
    await prisma.taskTimeEntry.deleteMany({
      where: { taskId: { in: taskIds } },
    });
    await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
  }
  const userIds = createdUserIds.splice(0);
  if (userIds.length) {
    for (const id of userIds) {
      await prisma.user.delete({ where: { id } }).catch(() => {});
    }
  }
  vi.restoreAllMocks();
});

describe("getJornada — agregação regular × overtime × não classificado (Fase 8.5)", () => {
  it("12. registros HUMAN sem classificação (regularSeconds/overtimeSeconds null) somam em humanUnclassifiedSeconds, nunca escondidos", async () => {
    const task = await createTestTask();
    // Registro HISTÓRICO/manual — sem classificação (exatamente como um
    // addTrackedSeconds legado, ou qualquer TaskTimeEntry anterior à Fase 8.5).
    await prisma.taskTimeEntry.create({
      data: entryData(task.id, { regularSeconds: null, overtimeSeconds: null }),
    });

    const result = await getJornada(DAY, DAY);

    expect(result.humanSeconds).toBe(3600);
    expect(result.humanRegularSeconds).toBe(0);
    expect(result.humanOvertimeSeconds).toBe(0);
    expect(result.humanUnclassifiedSeconds).toBe(3600); // não some, não vira 0 escondido
  });

  it("registro HUMAN classificado soma em regular/overtime, não em unclassified", async () => {
    const task = await createTestTask();
    await prisma.taskTimeEntry.create({
      data: entryData(task.id, { regularSeconds: 2400, overtimeSeconds: 1200 }),
    });

    const result = await getJornada(DAY, DAY);

    expect(result.humanRegularSeconds).toBe(2400);
    expect(result.humanOvertimeSeconds).toBe(1200);
    expect(result.humanUnclassifiedSeconds).toBe(0);
    expect(result.humanSeconds).toBe(3600);
  });

  it("mistura de classificados e não classificados soma corretamente em cada balde, sem se misturar", async () => {
    const taskA = await createTestTask();
    const taskB = await createTestTask();
    const taskC = await createTestTask();

    await prisma.taskTimeEntry.create({
      data: entryData(taskA.id, { regularSeconds: 3000, overtimeSeconds: 600 }),
    });
    await prisma.taskTimeEntry.create({
      data: entryData(taskB.id, {
        regularSeconds: null,
        overtimeSeconds: null,
      }),
    });
    await prisma.taskTimeEntry.create({
      data: entryData(taskC.id, {
        regularSeconds: 1000,
        overtimeSeconds: 2600,
      }),
    });

    const result = await getJornada(DAY, DAY);

    expect(result.humanRegularSeconds).toBe(4000); // 3000 + 1000
    expect(result.humanOvertimeSeconds).toBe(3200); // 600 + 2600
    expect(result.humanUnclassifiedSeconds).toBe(3600); // taskB
    expect(result.humanSeconds).toBe(10800); // 3 × 3600 — soma total intacta
  });

  it("AI/SYSTEM nunca entram nos baldes humanos (regular/overtime/unclassified), mesmo com campos preenchidos por engano", async () => {
    const task = await createTestTask();
    await prisma.taskTimeEntry.create({
      data: entryData(task.id, {
        executor: "AI",
        regularSeconds: null,
        overtimeSeconds: null,
      }),
    });

    const result = await getJornada(DAY, DAY);

    expect(result.humanSeconds).toBe(0);
    expect(result.humanRegularSeconds).toBe(0);
    expect(result.humanOvertimeSeconds).toBe(0);
    expect(result.humanUnclassifiedSeconds).toBe(0);
    expect(result.assistedSeconds).toBe(3600); // continua contando como assistido
  });

  it("não recalcula classificação histórica com a WorkSchedule atual — regularSeconds/overtimeSeconds vêm só do que já está gravado", async () => {
    const task = await createTestTask();
    // Um registro classificado há muito tempo, com valores que não batem
    // com nenhuma jornada "atual" plausível — getJornada deve devolver
    // exatamente o que está gravado, sem tentar re-derivar nada.
    await prisma.taskTimeEntry.create({
      data: entryData(task.id, { regularSeconds: 3599, overtimeSeconds: 1 }),
    });

    const result = await getJornada(DAY, DAY);

    expect(result.humanRegularSeconds).toBe(3599);
    expect(result.humanOvertimeSeconds).toBe(1);
  });
});

describe("getJornada — atribuição por performedById, não createdById (Fase 9.1)", () => {
  it("1. lançamento manual do admin para outro colaborador aparece SÓ no colaborador, nunca no admin", async () => {
    const task = await createTestTask();
    const admin = await createTestUser("Admin Gestor");
    const colaborador = await createTestUser("Colaborador Executor");

    // Exatamente o que createManualTimeEntry grava quando um admin lança
    // hora em nome de outro colaborador (lib/tarefas/repository.ts:893,902):
    // createdById = quem registrou, performedById = quem executou.
    await prisma.taskTimeEntry.create({
      data: {
        ...entryData(task.id, { regularSeconds: 3600, overtimeSeconds: 0 }),
        origin: "MANUAL",
        performedById: colaborador.id,
        createdById: admin.id,
      },
    });

    const colaboradorReport = await getJornada(DAY, DAY, colaborador.id);
    expect(colaboradorReport.humanSeconds).toBe(3600);
    expect(colaboradorReport.byUser.map((p) => p.userId)).toContain(
      colaborador.id,
    );

    const adminReport = await getJornada(DAY, DAY, admin.id);
    expect(adminReport.humanSeconds).toBe(0);
    expect(adminReport.byUser).toHaveLength(0);
  });

  it("2. relatório individual traz o nome real do colaborador em byUser", async () => {
    const task = await createTestTask();
    const user = await createTestUser("Ismael Correia");
    await prisma.taskTimeEntry.create({
      data: {
        ...entryData(task.id, { regularSeconds: 3600, overtimeSeconds: 0 }),
        performedById: user.id,
        createdById: user.id,
      },
    });

    const result = await getJornada(DAY, DAY, user.id);
    expect(result.byUser).toHaveLength(1);
    expect(result.byUser[0].userId).toBe(user.id);
    expect(result.byUser[0].name).toBe("Ismael Correia");
    // Período passado: a meta (da semana atual) não pertence a ele.
    expect(result.weeklyTargetInPeriod).toBe(false);
  });

  it("3+4. 'todos os colaboradores' separa cada pessoa em byUser, e a soma de byUser bate com o total humano", async () => {
    const task = await createTestTask();
    const userA = await createTestUser("Maria Silva");
    const userB = await createTestUser("João Souza");
    await prisma.taskTimeEntry.create({
      data: {
        ...entryData(task.id, { regularSeconds: 7200, overtimeSeconds: 0 }),
        seconds: 7200,
        performedById: userA.id,
        createdById: userA.id,
      },
    });
    await prisma.taskTimeEntry.create({
      data: {
        ...entryData(task.id, { regularSeconds: 1800, overtimeSeconds: 0 }),
        seconds: 1800,
        performedById: userB.id,
        createdById: userB.id,
      },
    });

    const result = await getJornada(DAY, DAY); // sem userId = todos

    expect(result.byUser).toHaveLength(2);
    const a = result.byUser.find((p) => p.userId === userA.id);
    const b = result.byUser.find((p) => p.userId === userB.id);
    expect(a).toMatchObject({ name: "Maria Silva", totalSeconds: 7200 });
    expect(b).toMatchObject({ name: "João Souza", totalSeconds: 1800 });

    const sum = result.byUser.reduce((acc, p) => acc + p.totalSeconds, 0);
    expect(sum).toBe(result.humanSeconds); // item 4 — sem entrada órfã aqui
  });

  it("5. sessões >150 não alteram agregados nem byUser — sessions[] é só uma vitrine capada", async () => {
    const task = await createTestTask();
    const user = await createTestUser("Colaborador Prolífico");
    const COUNT = 155;
    const base = new Date(`${DAY}T09:00:00.000Z`).getTime();
    await prisma.taskTimeEntry.createMany({
      data: Array.from({ length: COUNT }, (_, i) => ({
        tenantId: TENANT_ID,
        space: SPACE,
        taskId: task.id,
        executor: "HUMAN" as const,
        seconds: 60,
        startedAt: new Date(base + i * 60_000),
        endedAt: new Date(base + i * 60_000 + 60_000),
        regularSeconds: 60,
        overtimeSeconds: 0,
        performedById: user.id,
        createdById: user.id,
      })),
    });

    const result = await getJornada(DAY, DAY, user.id);

    expect(result.sessionCount).toBe(COUNT); // agregados contam TODAS
    expect(result.sessions.length).toBe(150); // vitrine capada
    expect(result.humanSeconds).toBe(COUNT * 60);
    expect(result.humanRegularSeconds).toBe(COUNT * 60);
    const person = result.byUser.find((p) => p.userId === user.id);
    expect(person?.totalSeconds).toBe(COUNT * 60);
    expect(person?.sessionCount).toBe(COUNT);
  });

  it("10. IA/Sistema/Monitoramento continuam como categorias próprias, nunca aparecem em byUser", async () => {
    const task = await createTestTask();
    const user = await createTestUser("Colaborador Com Automação Ao Lado");
    await prisma.taskTimeEntry.create({
      data: {
        ...entryData(task.id, { regularSeconds: 1000, overtimeSeconds: 0 }),
        seconds: 1000,
        performedById: user.id,
        createdById: user.id,
      },
    });
    await prisma.taskTimeEntry.create({
      data: { ...entryData(task.id, { executor: "AI" }), seconds: 2000 },
    });
    await prisma.taskTimeEntry.create({
      data: { ...entryData(task.id, { executor: "SYSTEM" }), seconds: 900 },
    });
    await prisma.taskTimeEntry.create({
      data: {
        ...entryData(task.id, { executor: "MONITORING" }),
        seconds: 300,
      },
    });

    const result = await getJornada(DAY, DAY);

    expect(result.byExecutor.find((e) => e.executor === "AI")?.seconds).toBe(
      2000,
    );
    expect(
      result.byExecutor.find((e) => e.executor === "SYSTEM")?.seconds,
    ).toBe(900);
    expect(
      result.byExecutor.find((e) => e.executor === "MONITORING")?.seconds,
    ).toBe(300);
    expect(result.byUser).toHaveLength(1); // só o HUMAN atribuível
    expect(result.assistedSeconds).toBe(2000 + 900 + 300);
  });
});

describe("getJornada — timezone da pessoa, não do processo (Fase 9.1)", () => {
  it("6. entrada perto da meia-noite em America/Sao_Paulo cai no dia LOCAL correto, não no dia UTC seguinte", async () => {
    const task = await createTestTask();
    const user = await createTestUser("Colaborador Noturno");
    // 23:30 em São Paulo (UTC-3) = 02:30 UTC do dia SEGUINTE. Ninguém
    // configurou WorkSchedule pra este usuário — getSchedule cai no default
    // (America/Sao_Paulo), exatamente o fuso operacional real.
    const startedAt = new Date("2026-03-10T23:30:00-03:00");
    const endedAt = new Date("2026-03-10T23:45:00-03:00");
    await prisma.taskTimeEntry.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        taskId: task.id,
        executor: "HUMAN",
        seconds: 900,
        startedAt,
        endedAt,
        regularSeconds: 0,
        overtimeSeconds: 900,
        performedById: user.id,
        createdById: user.id,
      },
    });

    const result = await getJornada(DAY, NEXT_DAY, user.id);
    const day10 = result.byDay.find((d) => d.date === DAY);
    const day11 = result.byDay.find((d) => d.date === NEXT_DAY);
    expect(day10?.humanSeconds).toBe(900); // dia local (BRT) correto
    expect(day11?.humanSeconds).toBe(0); // não vaza pro dia UTC seguinte
  });

  it("7. período de 1 dia não perde a entrada por causa da diferença UTC", async () => {
    const task = await createTestTask();
    const user = await createTestUser("Colaborador Noturno 2");
    const startedAt = new Date("2026-03-10T23:30:00-03:00");
    const endedAt = new Date("2026-03-10T23:45:00-03:00");
    await prisma.taskTimeEntry.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        taskId: task.id,
        executor: "HUMAN",
        seconds: 900,
        startedAt,
        endedAt,
        regularSeconds: 0,
        overtimeSeconds: 900,
        performedById: user.id,
        createdById: user.id,
      },
    });

    // Pede SÓ o dia 10 (BRT) — uma janela em UTC ingênua ([2026-03-10T00:00Z,
    // 2026-03-11T00:00Z)) excluiria esta entrada (02:30 UTC do dia 11).
    const result = await getJornada(DAY, DAY, user.id);
    expect(result.sessionCount).toBe(1);
    expect(result.humanSeconds).toBe(900);
  });
});

describe("getJornada — isolamento tenant/space (Fase 9.1)", () => {
  it("8. entrada de outro space e de outro tenant nunca aparecem no relatório", async () => {
    const task = await createTestTask(); // tenant "leadforge", space "marketing"
    const user = await createTestUser("Colaborador Multiespaço");

    await prisma.taskTimeEntry.create({
      data: {
        ...entryData(task.id, { regularSeconds: 1000, overtimeSeconds: 0 }),
        seconds: 1000,
        performedById: user.id,
        createdById: user.id,
      },
    });

    // Outro SPACE, mesmo tenant.
    const taskOtherSpace = await prisma.task.create({
      data: {
        tenantId: TENANT_ID,
        space: "solar",
        title: `Tarefa outro space ${randomUUID()}`,
      },
    });
    createdTaskIds.push(taskOtherSpace.id);
    await prisma.taskTimeEntry.create({
      data: {
        ...entryData(taskOtherSpace.id, {
          regularSeconds: 2000,
          overtimeSeconds: 0,
        }),
        space: "solar",
        seconds: 2000,
        performedById: user.id,
        createdById: user.id,
      },
    });

    // Outro TENANT, mesmo space (campo solto, sem FK — só testa o filtro).
    await prisma.taskTimeEntry.create({
      data: {
        ...entryData(task.id, { regularSeconds: 3000, overtimeSeconds: 0 }),
        tenantId: "outro-tenant",
        seconds: 3000,
        performedById: user.id,
        createdById: user.id,
      },
    });

    const result = await getJornada(DAY, DAY, user.id);
    expect(result.humanSeconds).toBe(1000); // só a entrada certa
    expect(result.sessionCount).toBe(1);
  });
});

describe("getJornada — meta semanal (Fase 9.2)", () => {
  // A meta semanal é sempre a SEMANA ATUAL (agora real), independente do
  // período [from,to] pedido — por isso as entries destes testes usam "agora"
  // (não a constante DAY, fixa em 2026-03-10) e o período pedido é HOJE, só
  // pra a mesma entry também aparecer em byUser (que só lista quem tem
  // trabalho DENTRO do período pedido).
  // Fuso PADRÃO (America/Sao_Paulo — ver `todayStrIn` no topo do arquivo),
  // não o do host: os usuários deste describe ou não configuram WorkSchedule
  // (default) ou configuram sem `timezone` explícito (mesmo default).
  function todayStr(): string {
    return todayStrIn(DEFAULT_TIMEZONE);
  }

  async function createScheduleWithTarget(
    userId: string,
    space: string,
    weeklyTargetMinutes: number | null,
  ) {
    await prisma.workSchedule.create({
      data: {
        userId,
        space,
        workDays: [0, 1, 2, 3, 4, 5, 6], // todo dia útil — evita flake perto da virada
        workStart: "00:00",
        workEnd: "23:59",
        weeklyTargetMinutes,
      },
    });
  }

  it("relatório individual traz weeklyTargetMinutes/workedWeekMinutes/remainingMinutes/completionPercent/targetStatus corretos", async () => {
    const task = await createTestTask();
    const user = await createTestUser("Colaboradora com Meta");
    await createScheduleWithTarget(user.id, SPACE, 44 * 60);

    const startedAt = new Date(Date.now() - 30 * 60 * 1000);
    const endedAt = new Date(Date.now() - 29 * 60 * 1000); // 60s
    await prisma.taskTimeEntry.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        taskId: task.id,
        executor: "HUMAN",
        seconds: 60,
        startedAt,
        endedAt,
        performedById: user.id,
        createdById: user.id,
      },
    });

    const today = todayStr();
    // `startedAt` é "agora - 30min": perto da virada BRT (00h-00h29), isso é
    // ONTEM local, não hoje — pedir só [hoje,hoje] faria o corte por dia de
    // `inRangeEntries` descartar a entry (ela não sumiria de
    // `weeklyTargetMinutes`/`workedWeekMinutes`, que somam a SEMANA inteira
    // via `getWeeklyTargetProgressBatch`, mas sumiria de `byUser`, que só
    // lista quem tem entry DENTRO do período pedido). Âncora o `from` no dia
    // real da entry (== hoje, exceto nesses ~30min após meia-noite) — mesma
    // lógica de `todayStrIn` no topo do arquivo, aplicada aqui.
    const entryDay = dayKeyInZone(startedAt, DEFAULT_TIMEZONE);
    const result = await getJornada(entryDay, today, user.id);

    expect(result.weeklyTargetMinutes).toBe(2640);
    expect(result.workedWeekMinutes).toBeGreaterThanOrEqual(1);
    expect(result.remainingMinutes).toBe(2640 - result.workedWeekMinutes);
    expect(result.completionPercent).toBe(
      Math.round((result.workedWeekMinutes / 2640) * 100),
    );
    expect(result.targetStatus).not.toBe("NO_TARGET");
    expect(result.weeklyTargetInPeriod).toBe(true);

    // O mesmo resumo aparece em byUser (usado em "Todos os colaboradores").
    const person = result.byUser.find((p) => p.userId === user.id);
    expect(person?.weeklyTargetMinutes).toBe(2640);
    expect(person?.targetStatus).toBe(result.targetStatus);
  });

  it("sem WorkSchedule configurada → NO_TARGET, nunca inventa meta", async () => {
    const task = await createTestTask();
    const user = await createTestUser("Colaborador Sem Meta");
    // Sem createScheduleWithTarget — getSchedule cai no default (sem meta).
    await prisma.taskTimeEntry.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        taskId: task.id,
        executor: "HUMAN",
        seconds: 60,
        startedAt: new Date(Date.now() - 60_000),
        endedAt: new Date(),
        performedById: user.id,
        createdById: user.id,
      },
    });

    const today = todayStr();
    const result = await getJornada(today, today, user.id);

    expect(result.targetStatus).toBe("NO_TARGET");
    expect(result.weeklyTargetMinutes).toBeNull();
    expect(result.remainingMinutes).toBeNull();
    expect(result.completionPercent).toBeNull();
  });

  it("8. isolamento por space — meta e horas de um space nunca vazam pro outro", async () => {
    const taskMarketing = await createTestTask();
    const taskSolar = await prisma.task.create({
      data: {
        tenantId: TENANT_ID,
        space: "solar",
        title: `Tarefa solar ${randomUUID()}`,
      },
    });
    createdTaskIds.push(taskSolar.id);

    const user = await createTestUser("Colaborador Dois Spaces");
    await createScheduleWithTarget(user.id, "marketing", 20 * 60);
    await createScheduleWithTarget(user.id, "solar", 50 * 60);

    await prisma.taskTimeEntry.create({
      data: {
        tenantId: TENANT_ID,
        space: "marketing",
        taskId: taskMarketing.id,
        executor: "HUMAN",
        seconds: 60,
        startedAt: new Date(Date.now() - 60_000),
        endedAt: new Date(),
        performedById: user.id,
        createdById: user.id,
      },
    });
    // Muito mais tempo no OUTRO space — se vazasse, o teste pegaria.
    await prisma.taskTimeEntry.create({
      data: {
        tenantId: TENANT_ID,
        space: "solar",
        taskId: taskSolar.id,
        executor: "HUMAN",
        seconds: 36_000, // 10h
        startedAt: new Date(Date.now() - 120_000),
        endedAt: new Date(Date.now() - 60_000),
        performedById: user.id,
        createdById: user.id,
      },
    });

    const today = todayStr();
    const result = await getJornada(today, today, user.id); // getActiveSpaceId mockado = "marketing"

    expect(result.weeklyTargetMinutes).toBe(20 * 60); // meta do marketing, não 50h do solar
    expect(result.workedWeekMinutes).toBeLessThan(60); // só o minuto do marketing, não as 10h do solar
  });
});

describe("getJornada — performance: menos round-trips (auditoria de lentidão em produção)", () => {
  async function createEntryNow(userId: string, taskId: string, seconds = 60) {
    const endedAt = new Date();
    const startedAt = new Date(endedAt.getTime() - seconds * 1000);
    await prisma.taskTimeEntry.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        taskId,
        executor: "HUMAN",
        seconds,
        startedAt,
        endedAt,
        performedById: userId,
        createdById: userId,
      },
    });
  }

  function toYmd(d: Date): string {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  /** ±2 dias em torno de agora (fuso do HOST, não de ninguém em particular) —
   *  janela larga o bastante pra conter o dia LOCAL de uma entry recém-criada
   *  não importa o fuso da pessoa (até UTC±14), sem depender de "hoje" do
   *  host coincidir com "hoje" de alguém em Tóquio perto da virada. */
  function wideRangeAroundNow(): { from: string; to: string } {
    const from = new Date();
    from.setDate(from.getDate() - 2);
    const to = new Date();
    to.setDate(to.getDate() + 2);
    return { from: toYmd(from), to: toYmd(to) };
  }

  // O CONTRATO de "1 query em vez de N" é testado em isolamento, sem
  // Postgres, em `weeklyTarget.test.ts` (`getWeeklyTargetProgressBatch`
  // recebe `db` por parâmetro exatamente pra permitir substituir por um
  // dublê e contar chamadas de forma determinística — espionar o client
  // real do Prisma aqui se mostrou frágil: os métodos do delegate não são
  // propriedades simples espionáveis). Este bloco cobre o resultado
  // END-TO-END continua correto com múltiplos colaboradores e fusos
  // diferentes depois do batching.
  it("N colaboradores no mesmo fuso (default, sem WorkSchedule própria) → cada um aparece certo em byUser", async () => {
    const task = await createTestTask();
    const users = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        createTestUser(`Colaborador Perf ${i}`),
      ),
    );
    for (const u of users) await createEntryNow(u.id, task.id, 120);

    // Janela larga (±2 dias, não "hoje" do host) — mesmo motivo do teste de
    // fusos abaixo: "hoje" em UTC (CI) diverge de "hoje" em America/Sao_Paulo
    // (fuso default destes usuários, sem WorkSchedule própria) por até 3h
    // todo dia (00h-03h UTC = 21h-23h59 BRT do dia anterior) — foi exatamente
    // isso que quebrou o CI usando só `todayStr()` aqui.
    const { from, to } = wideRangeAroundNow();
    const result = await getJornada(from, to); // "todos os colaboradores"

    expect(result.byUser).toHaveLength(5);
    for (const u of users) {
      const p = result.byUser.find((row) => row.userId === u.id);
      expect(p?.totalSeconds).toBe(120);
    }
  });

  it("colaboradores em fusos DIFERENTES preservam a própria meta/fuso depois do batching", async () => {
    const task = await createTestTask();
    const userSP = await createTestUser("Colaboradora São Paulo");
    const userTokyo = await createTestUser("Colaborador Tóquio");

    await prisma.workSchedule.create({
      data: {
        userId: userSP.id,
        space: SPACE,
        timezone: "America/Sao_Paulo",
        workDays: [0, 1, 2, 3, 4, 5, 6],
        workStart: "00:00",
        workEnd: "23:59",
        weeklyTargetMinutes: 20 * 60,
      },
    });
    await prisma.workSchedule.create({
      data: {
        userId: userTokyo.id,
        space: SPACE,
        timezone: "Asia/Tokyo",
        workDays: [0, 1, 2, 3, 4, 5, 6],
        workStart: "00:00",
        workEnd: "23:59",
        weeklyTargetMinutes: 30 * 60,
      },
    });
    await createEntryNow(userSP.id, task.id, 120);
    await createEntryNow(userTokyo.id, task.id, 180);

    // ±2 dias (não "hoje" do host) — a entry de Tóquio pode cair no dia LOCAL
    // seguinte/anterior ao "hoje" do host perto da virada de qualquer um dos
    // fusos; a janela larga garante que nenhuma das duas fique de fora.
    const { from, to } = wideRangeAroundNow();
    const result = await getJornada(from, to);

    const sp = result.byUser.find((p) => p.userId === userSP.id);
    const tokyo = result.byUser.find((p) => p.userId === userTokyo.id);
    expect(sp?.weeklyTargetMinutes).toBe(20 * 60);
    expect(tokyo?.weeklyTargetMinutes).toBe(30 * 60);
    expect(sp?.totalSeconds).toBe(120);
    expect(tokyo?.totalSeconds).toBe(180);
  });

  it("resultado idêntico ao esperado num período grande (90 dias) com múltiplos colaboradores", async () => {
    const task = await createTestTask();
    const userA = await createTestUser("Colaboradora Período Longo A");
    const userB = await createTestUser("Colaborador Período Longo B");

    const from = new Date(`${DAY}T00:00:00.000Z`);
    from.setUTCDate(from.getUTCDate() - 45);
    const to = new Date(`${DAY}T00:00:00.000Z`);
    to.setUTCDate(to.getUTCDate() + 45);
    const fromStr = from.toISOString().slice(0, 10);
    const toStr = to.toISOString().slice(0, 10);

    await prisma.taskTimeEntry.create({
      data: {
        ...entryData(task.id, { regularSeconds: 3600, overtimeSeconds: 0 }),
        performedById: userA.id,
        createdById: userA.id,
      },
    });
    await prisma.taskTimeEntry.create({
      data: {
        ...entryData(task.id, { regularSeconds: 1800, overtimeSeconds: 0 }),
        seconds: 1800,
        performedById: userB.id,
        createdById: userB.id,
      },
    });

    const result = await getJornada(fromStr, toStr);

    expect(result.byUser).toHaveLength(2);
    const a = result.byUser.find((p) => p.userId === userA.id);
    const b = result.byUser.find((p) => p.userId === userB.id);
    expect(a?.totalSeconds).toBe(3600);
    expect(b?.totalSeconds).toBe(1800);
    expect(result.humanSeconds).toBe(5400);
  });
});
