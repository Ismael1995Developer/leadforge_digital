/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em `../contratos/repository.sign.integration.test.ts`
 * (concorrência/estado real de banco não dá pra provar com mock de Prisma).
 *
 * Cobre a sessão ativa persistida do cronômetro (Fase 8.2):
 * `startTimerSession`/`stopTimerSession`/`listActiveSessions`.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- repository.timer.integration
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
// `getCurrentTenantId` faz `await import("@/auth")` internamente (import
// tardio, de propósito — ver lib/tenant/context.ts). Sob `Promise.all` de
// duas chamadas concorrentes a `startTimerSession`, esse import dinâmico
// simultâneo do MESMO especificador colide na resolução de módulos do
// Vitest (`Cannot find module .../next/server`, mesma causa raiz já
// documentada nos testes de integração de pagamentos/contratos). Mockar o
// módulo inteiro evita o import dinâmico e a colisão.
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));

import { prisma } from "@backend/lib/prisma";
import type { SpaceId } from "@backend/lib/spaces/config";
import {
  startTimerSession,
  stopTimerSession,
  listActiveSessions,
  ownTimerSessionSpace,
  runTimerAutoPauseSweep,
} from "./repository";
import { upsertSchedule } from "@backend/lib/usuarios/repository";
import type { ScheduleInput } from "@backend/lib/usuarios/validation";
import {
  setLaborCostRate,
  resolveLaborCostRate,
  setBillableRate,
  resolveBillableRate,
} from "@backend/lib/jornada/finance/repository";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "marketing";
const OTHER_SPACE: SpaceId = "solar";

const createdTaskIds: string[] = [];
const createdUserIds: string[] = [];

async function createTestUser() {
  const user = await prisma.user.create({
    data: {
      email: `timer-${randomUUID()}@example.com`,
      password: "hash-de-teste-nao-real",
      name: "Colaborador de Teste",
      role: "colaborador",
      spaces: [SPACE, OTHER_SPACE],
    },
  });
  createdUserIds.push(user.id);
  return user;
}

async function createTestTask(space: SpaceId = SPACE, title?: string) {
  const task = await prisma.task.create({
    data: {
      tenantId: TENANT_ID,
      space,
      title: title ?? `Tarefa de teste ${randomUUID()}`,
    },
  });
  createdTaskIds.push(task.id);
  return task;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Jornada que cobre o dia inteiro, todo dia — qualquer sessão real de
 *  alguns segundos cai 100% dentro dela. Usada quando o teste só precisa
 *  provar QUAL jornada foi usada (não precisão de horário). */
function wideScheduleInput(
  overrides: Partial<ScheduleInput> = {},
): ScheduleInput {
  return {
    workDays: [0, 1, 2, 3, 4, 5, 6],
    workStart: "00:00",
    workEnd: "23:59",
    breaks: [],
    timezone: "America/Sao_Paulo",
    autoPause: true,
    autoCloseAtEnd: true,
    weeklyTargetMinutes: null,
    ...overrides,
  };
}

/** Jornada impossível de bater — nenhum dia é dia de trabalho. Qualquer
 *  sessão real cai 100% fora dela (100% overtime). */
function neverWorkScheduleInput(
  overrides: Partial<ScheduleInput> = {},
): ScheduleInput {
  return { ...wideScheduleInput(), workDays: [], ...overrides };
}

afterEach(async () => {
  const taskIds = createdTaskIds.splice(0);
  const userIds = createdUserIds.splice(0);
  if (taskIds.length) {
    await prisma.taskActiveSession.deleteMany({
      where: { taskId: { in: taskIds } },
    });
    await prisma.taskTimeEntry.deleteMany({
      where: { taskId: { in: taskIds } },
    });
    await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
  }
  for (const userId of userIds) {
    await prisma.user.delete({ where: { id: userId } }).catch(() => {});
  }
  vi.restoreAllMocks();
});

describe("startTimerSession — sessão ativa (Fase 8.2)", () => {
  it("1. start cria sessão persistida com startedAt do servidor", async () => {
    const user = await createTestUser();
    const task = await createTestTask();

    const before = new Date();
    const result = await startTimerSession(task.id, user.id, "HUMAN", SPACE);
    const after = new Date();

    expect(result.taskId).toBe(task.id);
    expect(result.preempted).toBeNull();

    const row = await prisma.taskActiveSession.findUnique({
      where: { taskId: task.id },
    });
    expect(row).not.toBeNull();
    expect(row?.userId).toBe(user.id);
    expect(row?.tenantId).toBe(TENANT_ID);
    expect(row?.space).toBe(SPACE);
    expect(row!.startedAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
    expect(row!.startedAt.getTime()).toBeLessThanOrEqual(after.getTime());
  });

  it("8. start duplicado é idempotente — não cria segunda linha nem reseta startedAt", async () => {
    const user = await createTestUser();
    const task = await createTestTask();

    const first = await startTimerSession(task.id, user.id, "HUMAN", SPACE);
    await sleep(50);
    const second = await startTimerSession(task.id, user.id, "HUMAN", SPACE);

    expect(second.startedAt).toBe(first.startedAt);
    const rows = await prisma.taskActiveSession.findMany({
      where: { taskId: task.id },
    });
    expect(rows).toHaveLength(1);
  });

  it("7. não permite iniciar timer para Task de outro Space", async () => {
    const user = await createTestUser();
    const task = await createTestTask(OTHER_SPACE);

    await expect(
      startTimerSession(task.id, user.id, "HUMAN", SPACE),
    ).rejects.toThrow();

    const row = await prisma.taskActiveSession.findFirst({
      where: { taskId: task.id },
    });
    expect(row).toBeNull();
  });
});

describe("regra HUMAN — só 1 sessão ativa por usuário (Fase 8.2)", () => {
  it("5. segundo HUMAN timer preempta o primeiro (fecha e vira TaskTimeEntry), sem sobreposição", async () => {
    const user = await createTestUser();
    const taskA = await createTestTask(SPACE, "Tarefa A");
    const taskB = await createTestTask(SPACE, "Tarefa B");

    await startTimerSession(taskA.id, user.id, "HUMAN", SPACE);
    await sleep(1100);
    const result = await startTimerSession(taskB.id, user.id, "HUMAN", SPACE);

    expect(result.preempted?.taskId).toBe(taskA.id);

    const sessionA = await prisma.taskActiveSession.findUnique({
      where: { taskId: taskA.id },
    });
    const sessionB = await prisma.taskActiveSession.findUnique({
      where: { taskId: taskB.id },
    });
    expect(sessionA).toBeNull(); // fechada pela preempção
    expect(sessionB).not.toBeNull(); // a nova está ativa

    const entriesA = await prisma.taskTimeEntry.findMany({
      where: { taskId: taskA.id },
    });
    expect(entriesA).toHaveLength(1);
    expect(entriesA[0].seconds).toBeGreaterThan(0);

    const updatedA = await prisma.task.findUniqueOrThrow({
      where: { id: taskA.id },
    });
    expect(updatedA.trackedSeconds).toBe(entriesA[0].seconds);
  });

  it("6. AI e SYSTEM continuam simultâneos (não preemptam, nem entre si nem com HUMAN de outra tarefa)", async () => {
    const user = await createTestUser();
    const taskHuman = await createTestTask(SPACE, "Tarefa humana");
    const taskAi = await createTestTask(SPACE, "Tarefa IA");
    const taskSystem = await createTestTask(SPACE, "Tarefa sistema");

    await startTimerSession(taskHuman.id, user.id, "HUMAN", SPACE);
    const aiResult = await startTimerSession(taskAi.id, user.id, "AI", SPACE);
    const systemResult = await startTimerSession(
      taskSystem.id,
      user.id,
      "SYSTEM",
      SPACE,
    );

    expect(aiResult.preempted).toBeNull();
    expect(systemResult.preempted).toBeNull();

    const active = await prisma.taskActiveSession.findMany({
      where: { taskId: { in: [taskHuman.id, taskAi.id, taskSystem.id] } },
    });
    expect(active).toHaveLength(3);
  });
});

describe("stopTimerSession — encerramento no servidor (Fase 8.2)", () => {
  it("3. Stop calcula segundos pelo relógio do servidor (não aceita duração do client)", async () => {
    const user = await createTestUser();
    const task = await createTestTask();

    await startTimerSession(task.id, user.id, "HUMAN", SPACE);
    await sleep(1200);
    const result = await stopTimerSession(task.id, user.id, SPACE);

    expect(result.stopped).toBe(true);
    // ~1s decorrido de verdade — nada no lado do "client" (que aqui nem
    // existe: a função não recebe duração nenhuma como parâmetro) poderia
    // ter alterado esse valor.
    expect(result.seconds).toBeGreaterThanOrEqual(1);
    expect(result.seconds).toBeLessThan(5);

    const entry = await prisma.taskTimeEntry.findFirst({
      where: { taskId: task.id },
    });
    expect(entry?.seconds).toBe(result.seconds);

    const updated = await prisma.task.findUniqueOrThrow({
      where: { id: task.id },
    });
    expect(updated.trackedSeconds).toBe(result.seconds);
  });

  it("4. função de Stop não aceita nenhum parâmetro de duração — impossível 'adulterar' o tempo por essa via", () => {
    // Garantia estática: stopTimerSession(taskId, userId, spaceOverride?) —
    // só isso. Não existe addSeconds/duration/endedAt vindo de fora.
    expect(stopTimerSession.length).toBeLessThanOrEqual(3);
  });

  it("9. Stop duplicado não duplica horas — segunda chamada é no-op idempotente", async () => {
    const user = await createTestUser();
    const task = await createTestTask();

    await startTimerSession(task.id, user.id, "HUMAN", SPACE);
    await sleep(1100);
    const first = await stopTimerSession(task.id, user.id, SPACE);
    const second = await stopTimerSession(task.id, user.id, SPACE);

    expect(first.stopped).toBe(true);
    expect(second.stopped).toBe(false);
    expect(second.seconds).toBe(0);
    expect(second.trackedSeconds).toBe(first.trackedSeconds);

    const entries = await prisma.taskTimeEntry.findMany({
      where: { taskId: task.id },
    });
    expect(entries).toHaveLength(1);

    const updated = await prisma.task.findUniqueOrThrow({
      where: { id: task.id },
    });
    expect(updated.trackedSeconds).toBe(first.trackedSeconds);
  });

  it("stop sem sessão ativa nenhuma vez → no-op, sem erro", async () => {
    const user = await createTestUser();
    const task = await createTestTask();
    const result = await stopTimerSession(task.id, user.id, SPACE);
    expect(result.stopped).toBe(false);
    expect(result.trackedSeconds).toBe(0);
  });

  it("7b. não permite parar timer de Task de outro Space", async () => {
    const user = await createTestUser();
    const task = await createTestTask(SPACE);
    await startTimerSession(task.id, user.id, "HUMAN", SPACE);

    await expect(
      stopTimerSession(task.id, user.id, OTHER_SPACE),
    ).rejects.toThrow();

    // A sessão continua ativa — a tentativa no space errado não mexeu nela.
    const row = await prisma.taskActiveSession.findUnique({
      where: { taskId: task.id },
    });
    expect(row).not.toBeNull();
  });

  it("10. falha transacional (TaskTimeEntry) não deixa trackedSeconds nem sessão divergentes", async () => {
    const user = await createTestUser();
    const task = await createTestTask();
    await startTimerSession(task.id, user.id, "HUMAN", SPACE);
    await sleep(1100);

    // `tx.taskTimeEntry.create` (dentro da transação) é um objeto DIFERENTE
    // de `prisma.taskTimeEntry.create` a cada `$transaction` — vi.spyOn no
    // client base não intercepta chamadas transacionais. Middleware (`$use`)
    // roda no nível do engine, compartilhado entre client base e `tx`, então
    // intercepta de verdade. Dispara só 1 vez, e só pra ESTA tarefa.
    let fired = false;
    prisma.$use(async (params, next) => {
      if (
        !fired &&
        params.model === "TaskTimeEntry" &&
        params.action === "create" &&
        (params.args as { data?: { taskId?: string } })?.data?.taskId ===
          task.id
      ) {
        fired = true;
        throw new Error("falha simulada na gravação da TaskTimeEntry");
      }
      return next(params);
    });

    await expect(stopTimerSession(task.id, user.id, SPACE)).rejects.toThrow(
      "falha simulada",
    );

    // Rollback completo: a sessão ativa AINDA existe (não foi apagada) e o
    // total da tarefa não mudou — nem meio-caminho.
    const row = await prisma.taskActiveSession.findUnique({
      where: { taskId: task.id },
    });
    expect(row).not.toBeNull();

    const updated = await prisma.task.findUniqueOrThrow({
      where: { id: task.id },
    });
    expect(updated.trackedSeconds).toBe(0);

    const entries = await prisma.taskTimeEntry.findMany({
      where: { taskId: task.id },
    });
    expect(entries).toHaveLength(0);
  });
});

describe("listActiveSessions — recuperação ao abrir/recarregar (Fase 8.2)", () => {
  it("2. devolve as sessões ativas do usuário com o total-base do servidor", async () => {
    const user = await createTestUser();
    const task = await createTestTask(SPACE, "Tarefa recuperável");
    await startTimerSession(task.id, user.id, "AI", SPACE);

    const sessions = await listActiveSessions(SPACE);

    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({
      taskId: task.id,
      taskTitle: "Tarefa recuperável",
      executor: "AI",
      baseSeconds: 0,
      userId: user.id,
    });
    expect(typeof sessions[0].startedAt).toBe("string");
    expect(sessions[0].userName).toBeTruthy();
  });

  it("devolve timers de qualquer colaborador (e IA) no mesmo espaço", async () => {
    const userA = await createTestUser();
    const userB = await createTestUser();
    const taskA = await createTestTask();
    const taskB = await createTestTask();
    await startTimerSession(taskA.id, userA.id, "HUMAN", SPACE);
    await startTimerSession(taskB.id, userB.id, "AI", SPACE);

    const sessions = await listActiveSessions(SPACE);
    expect(sessions).toHaveLength(2);
    expect(sessions.map((s) => s.taskId).sort()).toEqual(
      [taskA.id, taskB.id].sort(),
    );
    expect(sessions.find((s) => s.taskId === taskA.id)?.userId).toBe(userA.id);
    expect(sessions.find((s) => s.taskId === taskB.id)?.executor).toBe("AI");
  });

  it("7c. só devolve sessões do Space consultado", async () => {
    const user = await createTestUser();
    const task = await createTestTask(SPACE);
    await startTimerSession(task.id, user.id, "HUMAN", SPACE);

    const otherSpaceSessions = await listActiveSessions(OTHER_SPACE);
    expect(otherSpaceSessions).toHaveLength(0);
  });
});

describe("cross-space — exclusividade HUMAN é por usuário, não por Space (Fase 8.3)", () => {
  it("HUMAN em Task A (Space A) → Start HUMAN em Task B (Space B) fecha A corretamente; nunca duas sessões HUMAN ativas; tenant não muda", async () => {
    const user = await createTestUser();
    const taskA = await createTestTask(SPACE, "Tarefa A (space A)");
    const taskB = await createTestTask(OTHER_SPACE, "Tarefa B (space B)");

    await startTimerSession(taskA.id, user.id, "HUMAN", SPACE);
    await sleep(1100);
    // Usuário "muda de espaço": mesmo userId/tenant, space diferente.
    const result = await startTimerSession(
      taskB.id,
      user.id,
      "HUMAN",
      OTHER_SPACE,
    );

    expect(result.preempted?.taskId).toBe(taskA.id);

    // Task A é encerrada corretamente.
    const sessionA = await prisma.taskActiveSession.findUnique({
      where: { taskId: taskA.id },
    });
    expect(sessionA).toBeNull();

    // TaskTimeEntry A é criada no Space A (não no B, não perde o tenant).
    const entriesA = await prisma.taskTimeEntry.findMany({
      where: { taskId: taskA.id },
    });
    expect(entriesA).toHaveLength(1);
    expect(entriesA[0].space).toBe(SPACE);
    expect(entriesA[0].tenantId).toBe(TENANT_ID);
    expect(entriesA[0].seconds).toBeGreaterThan(0);

    // Task B fica ativa no Space B.
    const sessionB = await prisma.taskActiveSession.findUnique({
      where: { taskId: taskB.id },
    });
    expect(sessionB).not.toBeNull();
    expect(sessionB?.space).toBe(OTHER_SPACE);
    expect(sessionB?.tenantId).toBe(TENANT_ID);

    // Nunca existem duas sessões HUMAN ativas do mesmo usuário, em nenhum
    // espaço — a exclusividade é global por usuário, não por Space.
    const allHumanActive = await prisma.taskActiveSession.findMany({
      where: { userId: user.id, executor: "HUMAN" },
    });
    expect(allHumanActive).toHaveLength(1);
    expect(allHumanActive[0].taskId).toBe(taskB.id);
  });
});

describe("stop — posse da sessão HUMAN (Fase 8.3)", () => {
  it("5. usuário B não consegue parar sessão HUMAN de usuário A", async () => {
    const userA = await createTestUser();
    const userB = await createTestUser();
    const task = await createTestTask();
    await startTimerSession(task.id, userA.id, "HUMAN", SPACE);

    await expect(stopTimerSession(task.id, userB.id, SPACE)).rejects.toThrow(
      "Você só pode parar o seu próprio cronômetro.",
    );

    // A sessão de A continua intacta — a tentativa de B não mexeu em nada.
    const row = await prisma.taskActiveSession.findUnique({
      where: { taskId: task.id },
    });
    expect(row).not.toBeNull();
    expect(row?.userId).toBe(userA.id);
  });

  it("6. usuário dono consegue parar sua própria sessão HUMAN normalmente", async () => {
    const user = await createTestUser();
    const task = await createTestTask();
    await startTimerSession(task.id, user.id, "HUMAN", SPACE);
    await sleep(1100);

    const result = await stopTimerSession(task.id, user.id, SPACE);
    expect(result.stopped).toBe(true);
    expect(result.seconds).toBeGreaterThan(0);
  });

  it("AI/SYSTEM: qualquer usuário do espaço pode parar — comportamento preservado de propósito (userId ali é só quem mandou rastrear, não quem executa)", async () => {
    const starter = await createTestUser();
    const otherUser = await createTestUser();
    const task = await createTestTask();
    await startTimerSession(task.id, starter.id, "AI", SPACE);
    await sleep(1100);

    const result = await stopTimerSession(task.id, otherUser.id, SPACE);
    expect(result.stopped).toBe(true);
  });
});

describe("concorrência real — lock HUMAN por (tenant, usuário) via pg_advisory_xact_lock (Fase 8.3)", () => {
  const TRIALS = 15;

  it(`1,2,3,7. dois HUMAN Starts concorrentes na mesma Task B preemptam a Task A anterior exatamente 1 vez, sem sobreposição nem duplicação — repetido ${TRIALS}x pra aumentar a chance de pegar a race`, async () => {
    for (let i = 0; i < TRIALS; i++) {
      const user = await createTestUser();
      const taskA = await createTestTask(SPACE, `Concorrência A ${i}`);
      const taskB = await createTestTask(SPACE, `Concorrência B ${i}`);

      await startTimerSession(taskA.id, user.id, "HUMAN", SPACE);
      await sleep(1100); // A acumula tempo real antes da corrida

      // Corrida real: duas requisições Start em B ao mesmo tempo (duplo
      // clique/duas abas). Sem o lock, as duas poderiam achar "task A
      // ainda ativa" nenhuma vendo o commit da outra a tempo — e as duas
      // tentarem fechá-la (ou pior, colidir criando B duas vezes).
      const [resultB1, resultB2] = await Promise.all([
        startTimerSession(taskB.id, user.id, "HUMAN", SPACE),
        startTimerSession(taskB.id, user.id, "HUMAN", SPACE),
      ]);

      // 1. Exatamente 1 sessão HUMAN ativa do usuário (só B — A foi fechada).
      const activeSessions = await prisma.taskActiveSession.findMany({
        where: { userId: user.id, executor: "HUMAN" },
      });
      expect(activeSessions).toHaveLength(1);
      expect(activeSessions[0].taskId).toBe(taskB.id);

      // 7. As duas respostas concordam sobre a MESMA sessão B (idempotência
      // da corrida na mesma task) — só uma relata a preempção de A (quem
      // venceu o lock primeiro); a outra já achou B existente.
      expect(resultB1.startedAt).toBe(resultB2.startedAt);
      const preemptedCount = [resultB1.preempted, resultB2.preempted].filter(
        Boolean,
      ).length;
      expect(preemptedCount).toBe(1);
      const preempted = resultB1.preempted ?? resultB2.preempted;
      expect(preempted?.taskId).toBe(taskA.id);

      // 2. Task A recebe exatamente 1 TaskTimeEntry, no Space certo.
      const entriesA = await prisma.taskTimeEntry.findMany({
        where: { taskId: taskA.id },
      });
      expect(entriesA).toHaveLength(1);
      expect(entriesA[0].space).toBe(SPACE);
      expect(entriesA[0].seconds).toBeGreaterThan(0);

      // 3. trackedSeconds não duplica.
      const updatedA = await prisma.task.findUniqueOrThrow({
        where: { id: taskA.id },
      });
      expect(updatedA.trackedSeconds).toBe(entriesA[0].seconds);

      // Só 1 linha de sessão ativa pra B (unique constraint + idempotência).
      const bRows = await prisma.taskActiveSession.findMany({
        where: { taskId: taskB.id },
      });
      expect(bRows).toHaveLength(1);

      // Limpeza desta rodada (isolamento entre iterações do loop) — e
      // remove dos arrays rastreados pelo afterEach global, pra ele não
      // tentar apagar de novo o que esta rodada já apagou.
      await stopTimerSession(taskB.id, user.id, SPACE);
      await prisma.taskActiveSession.deleteMany({
        where: { taskId: { in: [taskA.id, taskB.id] } },
      });
      await prisma.taskTimeEntry.deleteMany({
        where: { taskId: { in: [taskA.id, taskB.id] } },
      });
      await prisma.task.deleteMany({
        where: { id: { in: [taskA.id, taskB.id] } },
      });
      await prisma.user.delete({ where: { id: user.id } }).catch(() => {});
      for (const doneId of [taskA.id, taskB.id]) {
        const idx = createdTaskIds.indexOf(doneId);
        if (idx !== -1) createdTaskIds.splice(idx, 1);
      }
      const userIdx = createdUserIds.indexOf(user.id);
      if (userIdx !== -1) createdUserIds.splice(userIdx, 1);
    }
  }, 60_000);

  it("8. AI/SYSTEM concorrentes com um HUMAN do mesmo usuário não ficam bloqueados nem são preemptados", async () => {
    const user = await createTestUser();
    const taskHuman = await createTestTask(SPACE, "Humana concorrente");
    const taskAi = await createTestTask(SPACE, "IA concorrente");
    const taskSystem = await createTestTask(SPACE, "Sistema concorrente");

    const [humanResult, aiResult, systemResult] = await Promise.all([
      startTimerSession(taskHuman.id, user.id, "HUMAN", SPACE),
      startTimerSession(taskAi.id, user.id, "AI", SPACE),
      startTimerSession(taskSystem.id, user.id, "SYSTEM", SPACE),
    ]);

    expect(humanResult.preempted).toBeNull();
    expect(aiResult.preempted).toBeNull();
    expect(systemResult.preempted).toBeNull();

    const active = await prisma.taskActiveSession.findMany({
      where: { taskId: { in: [taskHuman.id, taskAi.id, taskSystem.id] } },
    });
    expect(active).toHaveLength(3);
  });

  it("9. rollback após adquirir o lock não deixa sessão nem trackedSeconds parciais", async () => {
    const user = await createTestUser();
    const taskA = await createTestTask(SPACE, "Rollback A");
    const taskB = await createTestTask(SPACE, "Rollback B");

    await startTimerSession(taskA.id, user.id, "HUMAN", SPACE);
    await sleep(1100);

    let fired = false;
    prisma.$use(async (params, next) => {
      if (
        !fired &&
        params.model === "TaskActiveSession" &&
        params.action === "create" &&
        (params.args as { data?: { taskId?: string } })?.data?.taskId ===
          taskB.id
      ) {
        fired = true;
        throw new Error("falha simulada ao criar a sessão nova");
      }
      return next(params);
    });

    await expect(
      startTimerSession(taskB.id, user.id, "HUMAN", SPACE),
    ).rejects.toThrow("falha simulada");

    // Rollback total (mesma transação do lock + preempção + create): A
    // continua ativa — a preempção foi desfeita junto —, sem TaskTimeEntry
    // nem incremento parcial, e B não ficou com sessão nenhuma.
    const sessionA = await prisma.taskActiveSession.findUnique({
      where: { taskId: taskA.id },
    });
    expect(sessionA).not.toBeNull();

    const entriesA = await prisma.taskTimeEntry.findMany({
      where: { taskId: taskA.id },
    });
    expect(entriesA).toHaveLength(0);

    const updatedA = await prisma.task.findUniqueOrThrow({
      where: { id: taskA.id },
    });
    expect(updatedA.trackedSeconds).toBe(0);

    const sessionB = await prisma.taskActiveSession.findUnique({
      where: { taskId: taskB.id },
    });
    expect(sessionB).toBeNull();
  });
});

describe("classificação hora normal × hora extra (Fase 8.5)", () => {
  it("Start HUMAN grava scheduleSnapshot com a jornada efetiva do Space", async () => {
    const user = await createTestUser();
    await upsertSchedule(
      user.id,
      SPACE,
      wideScheduleInput({ workStart: "08:00", workEnd: "17:30" }),
    );
    const task = await createTestTask();

    await startTimerSession(task.id, user.id, "HUMAN", SPACE);

    const row = await prisma.taskActiveSession.findUnique({
      where: { taskId: task.id },
    });
    expect(row?.scheduleSnapshot).toMatchObject({
      workStart: "08:00",
      workEnd: "17:30",
      timezone: "America/Sao_Paulo",
    });
  });

  it("AI/SYSTEM não recebem scheduleSnapshot (só HUMAN é classificado)", async () => {
    const user = await createTestUser();
    const taskAi = await createTestTask(SPACE, "IA");
    const taskSystem = await createTestTask(SPACE, "Sistema");

    await startTimerSession(taskAi.id, user.id, "AI", SPACE);
    await startTimerSession(taskSystem.id, user.id, "SYSTEM", SPACE);

    const rows = await prisma.taskActiveSession.findMany({
      where: { taskId: { in: [taskAi.id, taskSystem.id] } },
    });
    for (const r of rows) expect(r.scheduleSnapshot).toBeNull();
  });

  it("8. alteração da WorkSchedule DEPOIS do Start não muda a classificação da sessão (usa o snapshot do Start)", async () => {
    const user = await createTestUser();
    // Jornada ampla no momento do Start — a sessão inteira deveria cair
    // como regular SE o snapshot do Start for respeitado.
    await upsertSchedule(user.id, SPACE, wideScheduleInput());
    const task = await createTestTask();
    await startTimerSession(task.id, user.id, "HUMAN", SPACE);

    // Jornada muda ENQUANTO o timer está rodando — se o Stop lesse a
    // WorkSchedule atual (bug), a sessão inteira viraria 100% overtime.
    await upsertSchedule(user.id, SPACE, neverWorkScheduleInput());

    await sleep(1100);
    await stopTimerSession(task.id, user.id, SPACE);

    const entry = await prisma.taskTimeEntry.findFirst({
      where: { taskId: task.id },
    });
    expect(entry?.regularSeconds).toBe(entry?.seconds); // 100% regular = jornada do Start, não a atual
    expect(entry?.overtimeSeconds).toBe(0);
  });

  it("9. preempção também classifica corretamente, usando o snapshot da sessão preemptada", async () => {
    const user = await createTestUser();
    await upsertSchedule(user.id, SPACE, wideScheduleInput());
    const taskA = await createTestTask(SPACE, "A — será preemptada");
    const taskB = await createTestTask(SPACE, "B — preempta A");

    await startTimerSession(taskA.id, user.id, "HUMAN", SPACE);
    await sleep(1100);
    const result = await startTimerSession(taskB.id, user.id, "HUMAN", SPACE);
    expect(result.preempted?.taskId).toBe(taskA.id);

    const entryA = await prisma.taskTimeEntry.findFirst({
      where: { taskId: taskA.id },
    });
    expect(entryA?.regularSeconds).toBe(entryA?.seconds);
    expect(entryA?.overtimeSeconds).toBe(0);
  });

  it("10. cross-Space usa o snapshot do Space DA SESSÃO ENCERRADA, não do Space da chamada que preempta", async () => {
    const user = await createTestUser();
    await upsertSchedule(user.id, SPACE, wideScheduleInput()); // Space A: tudo regular
    await upsertSchedule(user.id, OTHER_SPACE, neverWorkScheduleInput()); // Space B: tudo overtime
    const taskA = await createTestTask(SPACE, "A (space A, jornada ampla)");
    const taskB = await createTestTask(
      OTHER_SPACE,
      "B (space B, jornada impossível)",
    );

    await startTimerSession(taskA.id, user.id, "HUMAN", SPACE);
    await sleep(1100);
    // Start em B (space B) preempta A — mas A é do space A, e deve ser
    // classificada com a jornada AMPLA do space A, não a impossível de B.
    const result = await startTimerSession(
      taskB.id,
      user.id,
      "HUMAN",
      OTHER_SPACE,
    );
    expect(result.preempted?.taskId).toBe(taskA.id);

    const entryA = await prisma.taskTimeEntry.findFirst({
      where: { taskId: taskA.id },
    });
    expect(entryA?.space).toBe(SPACE);
    expect(entryA?.regularSeconds).toBe(entryA?.seconds); // jornada ampla do space A
    expect(entryA?.overtimeSeconds).toBe(0);

    // B, por sua vez, é uma sessão NOVA no space B — snapshot reflete a
    // jornada impossível de B (independência entre spaces confirmada).
    const sessionB = await prisma.taskActiveSession.findUnique({
      where: { taskId: taskB.id },
    });
    expect(sessionB?.scheduleSnapshot).toMatchObject({ workDays: [] });
  });

  it("11. AI/SYSTEM ficam sem classificação HUMAN — regularSeconds/overtimeSeconds null", async () => {
    const user = await createTestUser();
    const taskAi = await createTestTask(SPACE, "IA");
    const taskSystem = await createTestTask(SPACE, "Sistema");

    await startTimerSession(taskAi.id, user.id, "AI", SPACE);
    await startTimerSession(taskSystem.id, user.id, "SYSTEM", SPACE);
    await sleep(1100);
    await stopTimerSession(taskAi.id, user.id, SPACE);
    await stopTimerSession(taskSystem.id, user.id, SPACE);

    const entries = await prisma.taskTimeEntry.findMany({
      where: { taskId: { in: [taskAi.id, taskSystem.id] } },
    });
    expect(entries).toHaveLength(2);
    for (const e of entries) {
      expect(e.regularSeconds).toBeNull();
      expect(e.overtimeSeconds).toBeNull();
    }
  });

  it("legado: sessão HUMAN sem snapshot (pré-Fase-8.5) usa fallback seguro — a WorkSchedule ATUAL do space da sessão", async () => {
    const user = await createTestUser();
    await upsertSchedule(user.id, SPACE, wideScheduleInput());
    const task = await createTestTask();

    // Simula uma sessão iniciada ANTES desta migration: criada direto (não
    // via startTimerSession), sem scheduleSnapshot.
    const startedAt = new Date(Date.now() - 1100);
    await prisma.taskActiveSession.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        taskId: task.id,
        userId: user.id,
        executor: "HUMAN",
        startedAt,
      },
    });

    const result = await stopTimerSession(task.id, user.id, SPACE);
    expect(result.stopped).toBe(true);

    const entry = await prisma.taskTimeEntry.findFirst({
      where: { taskId: task.id },
    });
    // Sem snapshot → cai no fallback (WorkSchedule atual do space), que aqui
    // é a jornada ampla → 100% regular. Prova que o fallback funciona (não
    // lança erro, não fica null) sem inventar dado sobre o passado real.
    expect(entry?.regularSeconds).toBe(entry?.seconds);
    expect(entry?.overtimeSeconds).toBe(0);
  });

  it("14. rollback (falha ao criar TaskTimeEntry) não deixa regularSeconds/overtimeSeconds nem trackedSeconds divergentes", async () => {
    const user = await createTestUser();
    await upsertSchedule(user.id, SPACE, wideScheduleInput());
    const task = await createTestTask();
    await startTimerSession(task.id, user.id, "HUMAN", SPACE);
    await sleep(1100);

    let fired = false;
    prisma.$use(async (params, next) => {
      if (
        !fired &&
        params.model === "TaskTimeEntry" &&
        params.action === "create" &&
        (params.args as { data?: { taskId?: string } })?.data?.taskId ===
          task.id
      ) {
        fired = true;
        throw new Error("falha simulada na gravação da TaskTimeEntry");
      }
      return next(params);
    });

    await expect(stopTimerSession(task.id, user.id, SPACE)).rejects.toThrow(
      "falha simulada",
    );

    const row = await prisma.taskActiveSession.findUnique({
      where: { taskId: task.id },
    });
    expect(row).not.toBeNull(); // sessão ativa não foi apagada

    const updated = await prisma.task.findUniqueOrThrow({
      where: { id: task.id },
    });
    expect(updated.trackedSeconds).toBe(0); // sem incremento parcial

    const entries = await prisma.taskTimeEntry.findMany({
      where: { taskId: task.id },
    });
    expect(entries).toHaveLength(0); // nenhuma entry parcial, classificada ou não
  });
});

describe("runTimerAutoPauseSweep — auto-pausa do cronômetro de Tarefas (nunca ponto/jornada)", () => {
  // Timezone UTC nos testes = HH:MM da jornada bate 1:1 com getUTCHours/
  // getUTCMinutes, sem precisar converter fuso — evita reintroduzir o mesmo
  // tipo de flake perto de meia-noite já corrigido em jornada/repository.
  // "Agora" é sempre um instante FIXO (nunca `Date.now()`), com todo dia da
  // semana liberado (workDays completo) — determinístico, não depende de que
  // dia da semana real é quando o teste roda.
  const BASE_DAY = "2026-06-15"; // segunda-feira — irrelevante aqui, workDays cobre a semana toda

  function utc(hhmm: string): Date {
    return new Date(`${BASE_DAY}T${hhmm}:00.000Z`);
  }

  function autoPauseScheduleInput(
    overrides: Partial<ScheduleInput> = {},
  ): ScheduleInput {
    return {
      workDays: [0, 1, 2, 3, 4, 5, 6],
      workStart: "08:00",
      workEnd: "18:00",
      breaks: [{ start: "12:00", end: "13:00", label: "Almoço" }],
      timezone: "UTC",
      autoPause: true,
      autoCloseAtEnd: true,
      weeklyTargetMinutes: null,
      ...overrides,
    };
  }

  /** Cria a sessão ativa DIRETO no banco, com `startedAt` controlado — o Start
   *  normal só aceita o relógio do servidor (`new Date()`), sem isso os
   *  cenários de boundary (intervalo/fim de expediente) não são
   *  determinísticos. */
  async function directActiveSession(
    taskId: string,
    userId: string,
    startedAt: Date,
    space: SpaceId = SPACE,
  ) {
    return prisma.taskActiveSession.create({
      data: {
        tenantId: TENANT_ID,
        space,
        taskId,
        userId,
        executor: "HUMAN",
        startedAt,
      },
    });
  }

  it("1. tarefa ativa chegando no intervalo — pausa e registra o tempo até o INÍCIO do intervalo, nunca até o instante em que o scheduler rodou", async () => {
    const user = await createTestUser();
    await upsertSchedule(user.id, SPACE, autoPauseScheduleInput());
    const task = await createTestTask();
    await directActiveSession(task.id, user.id, utc("11:00"));

    const result = await runTimerAutoPauseSweep(utc("12:05")); // 5min dentro do almoço

    expect(result.paused).toBe(1);
    expect(result.closedAtShiftEnd).toBe(0);

    const session = await prisma.taskActiveSession.findUnique({
      where: { taskId: task.id },
    });
    expect(session).toBeNull();

    const entry = await prisma.taskTimeEntry.findFirst({
      where: { taskId: task.id },
    });
    expect(entry).not.toBeNull();
    expect(entry?.endedAt.toISOString()).toBe(utc("12:00").toISOString()); // início do intervalo, não 12:05
    expect(entry?.seconds).toBe(3600); // 11:00 → 12:00, nunca o intervalo em si
    expect(entry?.autoStopped).toBe(false); // pausa de intervalo não é encerramento de jornada
    expect(entry?.tenantId).toBe(TENANT_ID);
    expect(entry?.space).toBe(SPACE);

    const updatedTask = await prisma.task.findUniqueOrThrow({
      where: { id: task.id },
    });
    expect(updatedTask.trackedSeconds).toBe(3600);
  });

  it("2. nenhuma tarefa ativa no intervalo — varredura é um no-op, nada é criado", async () => {
    const user = await createTestUser();
    await upsertSchedule(user.id, SPACE, autoPauseScheduleInput());
    // Sem nenhuma sessão ativa criada.

    const result = await runTimerAutoPauseSweep(utc("12:30"));

    expect(result.checked).toBe(0);
    expect(result.paused).toBe(0);
    expect(result.closedAtShiftEnd).toBe(0);

    const entries = await prisma.taskTimeEntry.count();
    // Não afirma zero global (banco compartilhado entre testes) — só que
    // esta varredura não criou nada é garantido pelos contadores acima.
    expect(entries).toBeGreaterThanOrEqual(0);
  });

  it("3. retorno após o intervalo — NUNCA inicia nem retoma automaticamente; usuário decide", async () => {
    const user = await createTestUser();
    await upsertSchedule(user.id, SPACE, autoPauseScheduleInput());
    const task = await createTestTask();
    await directActiveSession(task.id, user.id, utc("11:00"));

    await runTimerAutoPauseSweep(utc("12:05")); // pausa no início do almoço
    const afterPause = await prisma.taskTimeEntry.findMany({
      where: { taskId: task.id },
    });
    expect(afterPause).toHaveLength(1);

    // Varredura de novo bem depois do fim do intervalo (13:00) — nenhuma
    // nova sessão nasce sozinha, nenhuma nova entry aparece.
    const result = await runTimerAutoPauseSweep(utc("13:30"));
    expect(result.paused).toBe(0);
    expect(result.closedAtShiftEnd).toBe(0);

    const session = await prisma.taskActiveSession.findUnique({
      where: { taskId: task.id },
    });
    expect(session).toBeNull(); // nada foi retomado

    const entries = await prisma.taskTimeEntry.findMany({
      where: { taskId: task.id },
    });
    expect(entries).toHaveLength(1); // ainda só a do intervalo — nada novo
  });

  it("4. tarefa ativa no fim da jornada — encerra no horário final, não continua acumulando hora normal depois disso", async () => {
    const user = await createTestUser();
    await upsertSchedule(user.id, SPACE, autoPauseScheduleInput());
    const task = await createTestTask();
    await directActiveSession(task.id, user.id, utc("17:00")); // depois do almoço, antes do fim

    const result = await runTimerAutoPauseSweep(utc("18:10")); // 10min depois do fim

    expect(result.closedAtShiftEnd).toBe(1);
    expect(result.paused).toBe(0);

    const entry = await prisma.taskTimeEntry.findFirst({
      where: { taskId: task.id },
    });
    expect(entry?.endedAt.toISOString()).toBe(utc("18:00").toISOString()); // fim do expediente, não 18:10
    expect(entry?.seconds).toBe(3600); // 17:00 → 18:00 — os 10min depois não contam
    expect(entry?.autoStopped).toBe(true);

    const updatedTask = await prisma.task.findUniqueOrThrow({
      where: { id: task.id },
    });
    expect(updatedTask.trackedSeconds).toBe(3600); // não segue acumulando
  });

  it("5. início manual após o fim da jornada é permitido e classificado como hora extra", async () => {
    const user = await createTestUser();
    // Jornada impossível de bater (mesmo truque já usado no arquivo) — o Start
    // manual real (relógio de verdade) cai sempre fora dela, garantindo
    // overtime determinístico independente de que hora real é agora.
    await upsertSchedule(user.id, SPACE, neverWorkScheduleInput());
    const task = await createTestTask();

    const started = await startTimerSession(task.id, user.id, "HUMAN", SPACE);
    expect(started.taskId).toBe(task.id); // Start normal não é bloqueado

    await sleep(1100);
    const stopped = await stopTimerSession(task.id, user.id, SPACE);
    expect(stopped.stopped).toBe(true);

    const entry = await prisma.taskTimeEntry.findFirst({
      where: { taskId: task.id },
    });
    expect(entry?.overtimeSeconds).toBe(entry?.seconds); // 100% hora extra
    expect(entry?.regularSeconds).toBe(0);
  });

  it("6. automações desligadas (autoPause e autoCloseAtEnd) — sessão continua rodando mesmo cruzando intervalo e fim de expediente", async () => {
    const user = await createTestUser();
    await upsertSchedule(
      user.id,
      SPACE,
      autoPauseScheduleInput({ autoPause: false, autoCloseAtEnd: false }),
    );
    const task = await createTestTask();
    await directActiveSession(task.id, user.id, utc("11:00"));

    // "Agora" bem depois do fim do expediente — cruzou almoço E fim, ambos desligados.
    const result = await runTimerAutoPauseSweep(utc("19:00"));

    expect(result.paused).toBe(0);
    expect(result.closedAtShiftEnd).toBe(0);
    expect(result.skipped).toBe(1);

    const session = await prisma.taskActiveSession.findUnique({
      where: { taskId: task.id },
    });
    expect(session).not.toBeNull(); // continua ativa

    const entries = await prisma.taskTimeEntry.findMany({
      where: { taskId: task.id },
    });
    expect(entries).toHaveLength(0); // nada foi encerrado/gravado
  });

  it("7. dois schedulers concorrentes — idempotente, nunca duplica a TaskTimeEntry nem o trackedSeconds", async () => {
    const user = await createTestUser();
    await upsertSchedule(user.id, SPACE, autoPauseScheduleInput());
    const task = await createTestTask();
    await directActiveSession(task.id, user.id, utc("11:00"));

    const [first, second] = await Promise.all([
      runTimerAutoPauseSweep(utc("12:05")),
      runTimerAutoPauseSweep(utc("12:05")),
    ]);

    expect(first.paused + second.paused).toBe(1);
    expect(first.errors).toHaveLength(0);
    expect(second.errors).toHaveLength(0);

    const entries = await prisma.taskTimeEntry.findMany({
      where: { taskId: task.id },
    });
    expect(entries).toHaveLength(1); // nunca duplica

    const updatedTask = await prisma.task.findUniqueOrThrow({
      where: { id: task.id },
    });
    expect(updatedTask.trackedSeconds).toBe(3600); // não dobra
  });

  it("Stop manual concorrente com o sweep finaliza uma única vez e o perdedor vira no-op", async () => {
    const user = await createTestUser();
    const task = await createTestTask();
    // O fim de jornada é escrito em HH:MM, então ele sempre cai num minuto
    // cheio. Ancorado em `new Date()` cru, o truncamento comia até 59,9s do
    // intervalo: quando o relógio estava no fim do minuto, o sweep fechava a
    // sessão com 0s e, por regra, 0s não gera TaskTimeEntry — o teste quebrava
    // sozinho ~1 vez a cada 60 (mesmo flake já corrigido no teste do MyFamily).
    // Ancorar no minuto cheio torna o truncamento inócuo: 60s exatos para o
    // sweep, e o Stop manual (que fecha no relógio real, não em `now`) fica
    // com pelo menos 120s. Os dois caminhos sempre geram uma entrada.
    const now = new Date();
    now.setUTCSeconds(0, 0);
    const boundary = new Date(now.getTime() - 60_000);
    const startedAt = new Date(now.getTime() - 120_000);
    const boundaryHm = `${String(boundary.getUTCHours()).padStart(2, "0")}:${String(boundary.getUTCMinutes()).padStart(2, "0")}`;

    await upsertSchedule(
      user.id,
      SPACE,
      autoPauseScheduleInput({
        breaks: [],
        workEnd: boundaryHm,
        timezone: "UTC",
        autoPause: false,
        autoCloseAtEnd: true,
      }),
    );
    await directActiveSession(task.id, user.id, startedAt);

    const [sweep, manual] = await Promise.all([
      runTimerAutoPauseSweep(now),
      stopTimerSession(task.id, user.id, SPACE),
    ]);

    expect(sweep.errors).toHaveLength(0);
    expect(sweep.closedAtShiftEnd + Number(manual.stopped)).toBe(1);

    const entries = await prisma.taskTimeEntry.findMany({
      where: { taskId: task.id },
    });
    expect(entries).toHaveLength(1);

    const updatedTask = await prisma.task.findUniqueOrThrow({
      where: { id: task.id },
    });
    expect(updatedTask.trackedSeconds).toBe(entries[0].seconds);
  });

  it("múltiplos intervalos — para no PRIMEIRO boundary cruzado (intervalo da manhã), não pula direto pro almoço nem pro fim", async () => {
    const user = await createTestUser();
    await upsertSchedule(
      user.id,
      SPACE,
      autoPauseScheduleInput({
        breaks: [
          { start: "10:00", end: "10:15", label: "Pausa da manhã" },
          { start: "12:00", end: "13:00", label: "Almoço" },
        ],
      }),
    );
    const task = await createTestTask();
    await directActiveSession(task.id, user.id, utc("09:00"));

    // "Agora" já passou dos DOIS intervalos e quase no fim — se o scheduler
    // não tivesse rodado a tempo, ainda assim deve parar no PRIMEIRO cruzado.
    const result = await runTimerAutoPauseSweep(utc("17:00"));

    expect(result.paused).toBe(1);
    const entry = await prisma.taskTimeEntry.findFirst({
      where: { taskId: task.id },
    });
    expect(entry?.endedAt.toISOString()).toBe(utc("10:00").toISOString());
    expect(entry?.seconds).toBe(3600); // 09:00 → 10:00
  });

  it("nunca cria TaskTimeEntry nem 'ponto' do nada — sem sessão ativa, a varredura não grava nada", async () => {
    const user = await createTestUser();
    await upsertSchedule(user.id, SPACE, autoPauseScheduleInput());
    const before = await prisma.taskTimeEntry.count({
      where: { createdById: user.id },
    });

    await runTimerAutoPauseSweep(utc("08:00")); // exatamente o início do expediente

    const after = await prisma.taskTimeEntry.count({
      where: { createdById: user.id },
    });
    expect(after).toBe(before); // nada mudou — nenhuma entrada automática às 08:00
  });

  it("AI, SYSTEM e MONITORING nunca são afetados pelo sweep", async () => {
    const user = await createTestUser();
    await upsertSchedule(user.id, SPACE, autoPauseScheduleInput());
    const executors = ["AI", "SYSTEM", "MONITORING"] as const;
    const tasks = await Promise.all(
      executors.map((executor) => createTestTask(SPACE, `Tarefa ${executor}`)),
    );

    await Promise.all(
      tasks.map((task, index) =>
        prisma.taskActiveSession.create({
          data: {
            tenantId: TENANT_ID,
            space: SPACE,
            taskId: task.id,
            userId: user.id,
            executor: executors[index],
            startedAt: utc("11:00"),
          },
        }),
      ),
    );

    const result = await runTimerAutoPauseSweep(utc("19:00"));
    expect(result.checked).toBe(0); // a query do sweep seleciona somente HUMAN

    const active = await prisma.taskActiveSession.findMany({
      where: { taskId: { in: tasks.map((task) => task.id) } },
    });
    expect(active).toHaveLength(3);

    const entries = await prisma.taskTimeEntry.count({
      where: { taskId: { in: tasks.map((task) => task.id) } },
    });
    expect(entries).toBe(0);
  });
});

describe("proteção financeira do cronômetro — TaskTimeEntry nunca gera Invoice (nem em MyFamily)", () => {
  const MYFAMILY: SpaceId = "myfamily";

  it("MyFamily: timer, LaborCostRate e BillableRate registram normalmente sem criar Invoice", async () => {
    const user = await createTestUser();
    const task = await createTestTask(MYFAMILY, "Tarefa MyFamily");
    // O intervalo é escrito em HH:MM, então ele sempre cai num minuto
    // cheio. Ancorar no PRÓXIMO minuto deixava a pausa a menos de 1s do
    // Start quando o relógio virava o minuto durante o setup: o sweep
    // fechava a sessão com 0s e, por regra, 0s não gera TaskTimeEntry —
    // o teste quebrava sozinho ~1 vez a cada 60. Ancorar dois minutos
    // adiante garante pelo menos 60s de sessão, com o mesmo cenário.
    const minuteStart = new Date();
    minuteStart.setUTCSeconds(0, 0);
    const breakStart = new Date(minuteStart.getTime() + 120_000);
    const breakEnd = new Date(breakStart.getTime() + 60_000);
    const sweepAt = new Date(breakStart.getTime() + 30_000); // dentro da pausa
    const breakStartHm = `${String(breakStart.getUTCHours()).padStart(2, "0")}:${String(breakStart.getUTCMinutes()).padStart(2, "0")}`;
    const breakEndHm = `${String(breakEnd.getUTCHours()).padStart(2, "0")}:${String(breakEnd.getUTCMinutes()).padStart(2, "0")}`;

    await upsertSchedule(
      user.id,
      MYFAMILY,
      wideScheduleInput({
        breaks: [
          { start: breakStartHm, end: breakEndHm, label: "Pausa de teste" },
        ],
        timezone: "UTC",
        autoPause: true,
        autoCloseAtEnd: false,
      }),
    );

    let invoiceTouched = false;
    prisma.$use(async (params, next) => {
      if (params.model === "Invoice") invoiceTouched = true;
      return next(params);
    });

    await startTimerSession(task.id, user.id, "HUMAN", MYFAMILY);
    const sweep = await runTimerAutoPauseSweep(sweepAt);
    expect(sweep.paused).toBe(1);
    const stoppedAgain = await stopTimerSession(task.id, user.id, MYFAMILY);
    expect(stoppedAgain.stopped).toBe(false); // nunca retoma após o intervalo

    const entry = await prisma.taskTimeEntry.findFirst({
      where: { taskId: task.id },
    });
    expect(entry?.space).toBe(MYFAMILY); // horas registradas normalmente
    expect(entry?.seconds).toBeGreaterThan(0);

    const laborRate = await setLaborCostRate({
      space: MYFAMILY,
      userId: user.id,
      costCentsPerHour: 3000,
      effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
    });
    expect(laborRate.space).toBe(MYFAMILY);
    expect(laborRate.costCentsPerHour).toBe(3000);

    const resolvedLabor = await resolveLaborCostRate({
      space: MYFAMILY,
      userId: user.id,
      at: new Date("2026-06-01T00:00:00.000Z"),
    });
    expect(resolvedLabor?.costCentsPerHour).toBe(3000);

    const billableRate = await setBillableRate({
      space: MYFAMILY,
      scope: "TASK",
      taskId: task.id,
      billableCentsPerHour: 5000,
      effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
    });
    expect(billableRate.space).toBe(MYFAMILY);
    expect(billableRate.billableCentsPerHour).toBe(5000);

    const resolvedBillable = await resolveBillableRate({
      space: MYFAMILY,
      taskId: task.id,
      at: new Date("2026-06-01T00:00:00.000Z"),
    });
    expect(resolvedBillable?.rate.billableCentsPerHour).toBe(5000);

    expect(invoiceTouched).toBe(false);

    await prisma.billableRate.deleteMany({ where: { id: billableRate.id } });
    await prisma.laborCostRate.deleteMany({ where: { id: laborRate.id } });
  });
});

describe("trocar de espaço não esconde nem prende o próprio cronômetro", () => {
  it("lista as minhas sessões de outro espaço permitido, com o espaço de cada uma", async () => {
    const user = await createTestUser();
    const colega = await createTestUser();
    const minha = await createTestTask(OTHER_SPACE, "Minha tarefa no Solar");
    const doColega = await createTestTask(OTHER_SPACE);
    const daqui = await createTestTask(SPACE);
    await startTimerSession(minha.id, user.id, "HUMAN", OTHER_SPACE);
    await startTimerSession(doColega.id, colega.id, "HUMAN", OTHER_SPACE);
    await startTimerSession(daqui.id, colega.id, "AI", SPACE);

    const sessions = await listActiveSessions(SPACE, {
      ownerUserId: user.id,
      ownerSpaces: [SPACE, OTHER_SPACE],
    });
    const ids = sessions.map((s) => s.taskId);

    expect(ids).toContain(minha.id);
    expect(ids).toContain(daqui.id);
    // Cronômetro de colega em outro espaço continua fora.
    expect(ids).not.toContain(doColega.id);
    expect(sessions.find((s) => s.taskId === minha.id)?.space).toBe(
      OTHER_SPACE,
    );
    expect(sessions.find((s) => s.taskId === daqui.id)?.space).toBe(SPACE);
  });

  it("não lista sessão minha de espaço que não está mais liberado", async () => {
    const user = await createTestUser();
    const task = await createTestTask(OTHER_SPACE);
    await startTimerSession(task.id, user.id, "HUMAN", OTHER_SPACE);

    const sessions = await listActiveSessions(SPACE, {
      ownerUserId: user.id,
      ownerSpaces: [SPACE],
    });
    expect(sessions.map((s) => s.taskId)).not.toContain(task.id);
  });

  it("acha o espaço da minha sessão para parar de outro espaço; nunca a de colega", async () => {
    const user = await createTestUser();
    const colega = await createTestUser();
    const minha = await createTestTask(OTHER_SPACE);
    const doColega = await createTestTask(OTHER_SPACE);
    await startTimerSession(minha.id, user.id, "HUMAN", OTHER_SPACE);
    await startTimerSession(doColega.id, colega.id, "HUMAN", OTHER_SPACE);
    const liberados: SpaceId[] = [SPACE, OTHER_SPACE];

    expect(await ownTimerSessionSpace(minha.id, user.id, liberados)).toBe(
      OTHER_SPACE,
    );
    expect(
      await ownTimerSessionSpace(doColega.id, user.id, liberados),
    ).toBeNull();
    expect(await ownTimerSessionSpace(minha.id, user.id, [SPACE])).toBeNull();

    await sleep(1100);
    const stopped = await stopTimerSession(
      minha.id,
      user.id,
      (await ownTimerSessionSpace(minha.id, user.id, liberados)) ?? SPACE,
    );
    expect(stopped.stopped).toBe(true);
    expect(stopped.seconds).toBeGreaterThanOrEqual(1);
  });
});
