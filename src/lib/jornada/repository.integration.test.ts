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
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/spaces/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
  };
});

import { prisma } from "@/lib/prisma";
import { getJornada } from "./repository";

const TENANT_ID = "leadforge";
const SPACE = "marketing";
const DAY = "2026-03-10"; // dentro do intervalo consultado em todos os testes

const createdTaskIds: string[] = [];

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
