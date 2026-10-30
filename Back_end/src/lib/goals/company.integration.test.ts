/**
 * Meta da EMPRESA (Feature-005) contra o Postgres real de TESTE: realizado =
 * soma dos espaços consolidados, metas de espaço intocadas, só receita
 * recebida, fechamento mensal com snapshot e config de ano própria.
 *
 * Março/2030, "agora" = sexta 15/03 15:00 local, como as demais integrações
 * de metas.
 *
 * Como rodar localmente:
 *   node scripts/run-with-test-env.mjs vitest run src/lib/goals/company.integration
 */

import { randomUUID } from "crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import type { BusinessWindow } from "@backend/lib/tickets/business-calendar";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import type { GoalCalendar } from "./calendar";
import { closePendingGoalMonths } from "./close";
import { COMPANY_GOAL_SPACE } from "./metrics-meta";
import { getGoalsOverview } from "./overview";
import { createGoal, listGoals } from "./repository";
import {
  getSpaceGoalYearConfig,
  upsertSpaceGoalYearConfig,
} from "./year-config";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const TZ = "America/Sao_Paulo";
const run = randomUUID().slice(0, 8);
const T = `goals-emp-${run}`;
const OUTRO = `goals-emp-outro-${run}`;
const EMPRESA = { tenantId: T, space: COMPANY_GOAL_SPACE };
const MARKETING = { tenantId: T, space: "marketing" };
const WINDOW: BusinessWindow = {
  businessDays: [1, 2, 3, 4, 5],
  businessStart: "08:00",
  businessEnd: "18:00",
  timezone: TZ,
};
const CALENDAR: GoalCalendar = { window: WINDOW, exceptions: [] };
const NOW = new Date("2030-03-15T18:00:00Z");
const CRIACAO = {
  actorId: "ator",
  timezone: TZ,
  now: new Date("2029-12-01T12:00:00-03:00"),
};
const VIEWER = { canReadFinance: true };

const pago = (tenantId: string, space: string, amount: number) =>
  prisma.invoice.create({
    data: {
      tenantId,
      space,
      type: "RECEIVABLE",
      status: "PAID",
      description: "meta empresa",
      amount,
      dueDate: new Date("2030-03-10T00:00:00Z"),
      paidAt: new Date("2030-03-12T15:00:00Z"),
    },
  });

beforeAll(async () => {
  requireTestDatabaseUrl();
  await pago(T, "marketing", 1000);
  await pago(T, "myfamily", 200);
  await pago(T, "solar", 300);
  // Fora da empresa: Particular e outro tenant.
  await pago(T, "particular", 5000);
  await pago(OUTRO, "marketing", 9000);
});

afterAll(async () => {
  const tenants = { tenantId: { in: [T, OUTRO] } };
  await prisma.goalRevision.deleteMany({ where: tenants });
  await prisma.goalMonth.deleteMany({ where: { goal: tenants } });
  await prisma.goal.deleteMany({ where: tenants });
  await prisma.spaceGoalYearConfig.deleteMany({ where: tenants });
  await prisma.invoice.deleteMany({ where: tenants });
  await prisma.userActivityEvent.deleteMany({ where: tenants });
});

describe("meta da empresa", () => {
  it("só aceita receita recebida", async () => {
    await expect(
      createGoal(
        EMPRESA,
        { year: 2030, metric: "SALES_COUNT", annualTarget: 10 },
        CRIACAO,
      ),
    ).rejects.toThrow(/não se aplica/);
  });

  it("realizado = soma dos espaços consolidados; a meta do espaço segue só com o dele", async () => {
    await createGoal(
      EMPRESA,
      { year: 2030, metric: "REVENUE_RECEIVED", annualTarget: 12_000_00 },
      CRIACAO,
    );
    await createGoal(
      MARKETING,
      { year: 2030, metric: "REVENUE_RECEIVED", annualTarget: 6_000_00 },
      CRIACAO,
    );

    const empresa = await getGoalsOverview(EMPRESA, {
      calendar: CALENDAR,
      viewer: VIEWER,
      now: NOW,
    });
    expect(empresa.goals).toHaveLength(1);
    // 1000 + 200 + 300 — sem Particular nem o outro tenant.
    expect(empresa.goals[0]).toMatchObject({
      metric: "REVENUE_RECEIVED",
      realized: 1500_00,
    });

    const espaco = await getGoalsOverview(MARKETING, {
      calendar: CALENDAR,
      viewer: VIEWER,
      now: NOW,
    });
    expect(espaco.goals.map((g) => g.realized)).toEqual([1000_00]);
  });

  it("listar as metas do espaço nunca traz a da empresa, e vice-versa", async () => {
    const doEspaco = await listGoals(MARKETING, { year: 2030 });
    const daEmpresa = await listGoals(EMPRESA, { year: 2030 });
    expect(doEspaco.map((g) => g.annualTarget)).toEqual([6_000_00]);
    expect(daEmpresa.map((g) => g.annualTarget)).toEqual([12_000_00]);
  });

  it("fechamento congela março pela soma dos espaços", async () => {
    const result = await closePendingGoalMonths(EMPRESA, {
      calendar: CALENDAR,
      now: new Date("2030-04-02T12:00:00Z"),
    });
    const marco = result.closed.find((c) => c.month === 3);
    expect(marco).toBeDefined();
    const mes = await prisma.goalMonth.findFirst({
      where: { goal: { tenantId: T, space: COMPANY_GOAL_SPACE }, month: 3 },
    });
    expect(mes?.realizedAtClose).toBe(1500_00);
    expect(mes?.closedAt).not.toBeNull();
  });

  it("início do ano é da empresa, independente do espaço", async () => {
    await upsertSpaceGoalYearConfig(
      EMPRESA,
      { year: 2031, activeFromMonth: 4 },
      { actorId: "ator", timezone: TZ, now: CRIACAO.now },
    );
    await expect(getSpaceGoalYearConfig(EMPRESA, 2031)).resolves.toMatchObject({
      activeFromMonth: 4,
    });
    await expect(
      getSpaceGoalYearConfig(MARKETING, 2031),
    ).resolves.toMatchObject({ activeFromMonth: 1 });
  });
});
