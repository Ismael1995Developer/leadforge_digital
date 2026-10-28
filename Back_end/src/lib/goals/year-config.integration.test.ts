/**
 * Config do ano operacional + redistribuição de metas existentes.
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { createGoal, getGoalWithMonths } from "./repository";
import {
  getSpaceGoalYearConfig,
  upsertSpaceGoalYearConfig,
} from "./year-config";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const run = randomUUID().slice(0, 8);
const TENANT = `goals-cfg-${run}`;
const SCOPE = { tenantId: TENANT, space: "marketing" as const };
const TZ = "America/Sao_Paulo";
const ATOR = `ator-${run}`;
const ANTES = new Date("2029-12-01T12:00:00-03:00");

beforeEach(() => {
  requireTestDatabaseUrl();
});

afterEach(async () => {
  await prisma.goalRevision.deleteMany({ where: { tenantId: TENANT } });
  await prisma.goalMonth.deleteMany({
    where: { goal: { tenantId: TENANT } },
  });
  await prisma.goal.deleteMany({ where: { tenantId: TENANT } });
  await prisma.spaceGoalYearConfig.deleteMany({ where: { tenantId: TENANT } });
});

describe("SpaceGoalYearConfig", () => {
  it("default ausente = mês 1; PUT redistribui metas ativas", async () => {
    const before = await getSpaceGoalYearConfig(SCOPE, 2030);
    expect(before).toEqual({
      year: 2030,
      activeFromMonth: 1,
      persisted: false,
    });

    const goal = await createGoal(
      SCOPE,
      { year: 2030, metric: "SALES_COUNT", annualTarget: 120 },
      { actorId: ATOR, timezone: TZ, now: ANTES },
    );
    expect(goal.months.every((m) => m.target === 10)).toBe(true);

    const result = await upsertSpaceGoalYearConfig(
      SCOPE,
      { year: 2030, activeFromMonth: 10 },
      { actorId: ATOR, timezone: TZ, now: ANTES },
    );
    expect(result.config.activeFromMonth).toBe(10);
    expect(result.goalsUpdated).toBe(1);

    const updated = await getGoalWithMonths(SCOPE, goal.id, {
      timezone: TZ,
      now: ANTES,
    });
    expect(updated?.months.slice(0, 9).map((m) => m.target)).toEqual(
      Array(9).fill(0),
    );
    expect(updated?.months.slice(0, 9).map((m) => m.weightBps)).toEqual(
      Array(9).fill(0),
    );
    expect(updated!.months.slice(9).reduce((a, m) => a + m.target, 0)).toBe(
      120,
    );

    const revisions = await prisma.goalRevision.findMany({
      where: { goalId: goal.id, kind: "ACTIVE_FROM_CHANGED" },
    });
    expect(revisions).toHaveLength(1);
  });

  it("criação após config herda activeFromMonth", async () => {
    await upsertSpaceGoalYearConfig(
      SCOPE,
      { year: 2030, activeFromMonth: 10 },
      { actorId: ATOR, timezone: TZ, now: ANTES },
    );
    const goal = await createGoal(
      SCOPE,
      { year: 2030, metric: "NEW_LEADS", annualTarget: 90 },
      { actorId: ATOR, timezone: TZ, now: ANTES },
    );
    expect(goal.months.slice(0, 9).map((m) => m.target)).toEqual(
      Array(9).fill(0),
    );
    expect(goal.months.slice(9).map((m) => m.target)).toEqual([30, 30, 30]);
  });
});
