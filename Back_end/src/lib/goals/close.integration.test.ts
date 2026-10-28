/**
 * Fechamento mensal (GOALS.7) contra Postgres de teste: grava snapshot,
 * idempotência e uso do realizado congelado.
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { closePendingGoalMonths } from "./close";
import { createGoal, getGoalWithMonths } from "./repository";
import type { GoalCalendar } from "./calendar";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const run = randomUUID().slice(0, 8);
const TENANT = `goals-close-${run}`;
const SCOPE = { tenantId: TENANT, space: "marketing" as const };
const TZ = "America/Sao_Paulo";
const ATOR = `ator-${run}`;

const calendar: GoalCalendar = {
  window: {
    businessDays: [1, 2, 3, 4, 5],
    businessStart: "08:00",
    businessEnd: "18:00",
    timezone: TZ,
  },
  exceptions: [],
};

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

describe("closePendingGoalMonths", () => {
  it("fecha mês inativo (peso 0) como 0/0 sem tratar como falha", async () => {
    const { upsertSpaceGoalYearConfig } = await import("./year-config");
    await upsertSpaceGoalYearConfig(
      SCOPE,
      { year: 2030, activeFromMonth: 10 },
      {
        actorId: ATOR,
        timezone: TZ,
        now: new Date("2029-12-01T12:00:00-03:00"),
      },
    );
    const goal = await createGoal(
      SCOPE,
      { year: 2030, metric: "SALES_COUNT", annualTarget: 90 },
      {
        actorId: ATOR,
        timezone: TZ,
        now: new Date("2029-12-01T12:00:00-03:00"),
      },
    );
    const marco = new Date("2030-03-15T12:00:00-03:00");
    const first = await closePendingGoalMonths(SCOPE, {
      calendar,
      now: marco,
    });
    expect(first.closed.map((c) => c.month).sort()).toEqual([1, 2]);
    expect(
      first.closed.every(
        (c) => c.requiredTarget === 0 && c.realizedAtClose === 0,
      ),
    ).toBe(true);

    const withMonths = await getGoalWithMonths(SCOPE, goal.id, {
      timezone: TZ,
      now: marco,
    });
    expect(withMonths?.months[0].requiredTarget).toBe(0);
    expect(withMonths?.months[0].realizedAtClose).toBe(0);
  });

  it("fecha mês terminado, é idempotente e congela o realizado", async () => {
    const antes = new Date("2029-12-01T12:00:00-03:00");
    const goal = await createGoal(
      SCOPE,
      { year: 2030, metric: "SALES_COUNT", annualTarget: 120 },
      { actorId: ATOR, timezone: TZ, now: antes },
    );

    // 15/03/2030: jan e fev terminaram — devem fechar.
    const marco = new Date("2030-03-15T12:00:00-03:00");
    const first = await closePendingGoalMonths(SCOPE, {
      calendar,
      now: marco,
    });
    expect(first.closed.map((c) => c.month).sort()).toEqual([1, 2]);

    const withMonths = await getGoalWithMonths(SCOPE, goal.id, {
      timezone: TZ,
      now: marco,
    });
    expect(withMonths?.months[0].closedAt).not.toBeNull();
    expect(withMonths?.months[0].realizedAtClose).toBe(0);
    expect(withMonths?.months[0].requiredTarget).toBeTypeOf("number");
    const frozenRequired = withMonths!.months[0].requiredTarget;
    const frozenRealized = withMonths!.months[0].realizedAtClose;
    const frozenClosedAt = withMonths!.months[0].closedAt;

    const second = await closePendingGoalMonths(SCOPE, {
      calendar,
      now: marco,
    });
    expect(second.closed).toHaveLength(0);

    const again = await getGoalWithMonths(SCOPE, goal.id, {
      timezone: TZ,
      now: marco,
    });
    expect(again?.months[0].requiredTarget).toBe(frozenRequired);
    expect(again?.months[0].realizedAtClose).toBe(frozenRealized);
    expect(again?.months[0].closedAt).toBe(frozenClosedAt);
  });
});
