/**
 * Trilha secundária quebrada (GOALS.2): se o espelho em `UserActivityEvent`
 * lançar, a meta já confirmada continua de pé e a chamada não falha — a
 * GoalRevision, gravada na transação, é a auditoria. Arquivo próprio porque
 * o mock do módulo de auditoria vale para o arquivo inteiro.
 *
 * Como rodar localmente:
 *   node scripts/run-with-test-env.mjs vitest run src/lib/goals/repository.audit-failure.integration
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/auditoria/repository", () => ({
  recordChange: vi.fn().mockRejectedValue(new Error("trilha fora do ar")),
  recordActivity: vi.fn().mockRejectedValue(new Error("trilha fora do ar")),
}));

import { prisma } from "@backend/lib/prisma";
import { recordChange } from "@backend/lib/auditoria/repository";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { archiveGoal, createGoal, updateGoal } from "./repository";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const TENANT = `goals-audit-${randomUUID().slice(0, 8)}`;
const scope = { tenantId: TENANT, space: "marketing" };
const ctx = {
  actorId: "ator",
  timezone: "America/Sao_Paulo",
  now: new Date("2029-12-01T12:00:00-03:00"),
};

afterEach(async () => {
  const ids = (
    await prisma.goal.findMany({
      where: { tenantId: TENANT },
      select: { id: true },
    })
  ).map((g) => g.id);
  await prisma.goalRevision.deleteMany({ where: { goalId: { in: ids } } });
  await prisma.goalMonth.deleteMany({ where: { goalId: { in: ids } } });
  await prisma.goal.deleteMany({ where: { id: { in: ids } } });
});

describe("falha na trilha secundária", () => {
  it("não desfaz nem derruba criar, editar e arquivar", async () => {
    requireTestDatabaseUrl();
    const goal = await createGoal(
      scope,
      { year: 2030, metric: "NEW_LEADS", annualTarget: 1_200 },
      ctx,
    );
    const updated = await updateGoal(
      scope,
      goal.id,
      { version: 1, annualTarget: 2_400 },
      ctx,
    );
    const archived = await archiveGoal(scope, goal.id, { version: 2 }, ctx);

    // A falha simulada de fato aconteceu nas três chamadas.
    expect(vi.mocked(recordChange)).toHaveBeenCalledTimes(3);
    expect(updated.annualTarget).toBe(2_400);
    expect(archived.archivedAt).not.toBeNull();
    const kinds = (
      await prisma.goalRevision.findMany({
        where: { goalId: goal.id },
        orderBy: [{ changedAt: "asc" }, { id: "asc" }],
      })
    ).map((r) => r.kind);
    expect(kinds).toEqual(["CREATED", "TARGET_CHANGED", "ARCHIVED"]);
  });
});
