/**
 * Progresso em LOTE das metas (GOALS.6) contra o Postgres real de TESTE.
 *
 * Março/2030 (seg–sex, sem feriado nacional), "agora" = sexta 15/03 15:00
 * local — o mesmo calendário do teste de progresso individual. Os casos
 * numerados seguem o briefing.
 *
 * Como rodar localmente:
 *   node scripts/run-with-test-env.mjs vitest run src/lib/goals/overview.integration
 */

import { randomUUID } from "crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
// Repassa para a coleta real, só para contar quantas vezes ela roda.
vi.mock("@backend/lib/faturamento-horas/collect", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@backend/lib/faturamento-horas/collect")
    >();
  return { ...actual, collectTimeItems: vi.fn(actual.collectTimeItems) };
});

import { prisma } from "@backend/lib/prisma";
import { collectTimeItems } from "@backend/lib/faturamento-horas/collect";
import type { BusinessWindow } from "@backend/lib/tickets/business-calendar";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import type { GoalCalendar } from "./calendar";
import { getGoalsOverview } from "./overview";
import { archiveGoal, createGoal } from "./repository";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const TZ = "America/Sao_Paulo";
const run = randomUUID().slice(0, 8);
const T = `goals-ov-${run}`;
const OUTRO_TENANT = `goals-ov-outro-${run}`;
const SCOPE = { tenantId: T, space: "marketing" };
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
const FINANCEIRO = { canReadFinance: true };
const SEM_FINANCEIRO = { canReadFinance: false };

const ids: Record<string, string> = {};

const create = (
  scope: { tenantId: string; space: string },
  metric: Parameters<typeof createGoal>[1]["metric"],
  annualTarget: number,
  year = 2030,
) => createGoal(scope, { year, metric, annualTarget }, CRIACAO);

const overview = (
  viewer = FINANCEIRO,
  scope: { tenantId: string; space: string } = SCOPE,
) => getGoalsOverview(scope, { calendar: CALENDAR, viewer, now: NOW });

const metrics = async (viewer = FINANCEIRO) =>
  (await overview(viewer)).goals.map((g) => g.metric).sort();

beforeAll(async () => {
  requireTestDatabaseUrl();
  await prisma.deal.createMany({
    data: [
      ...Array.from({ length: 2 }, () => ({
        tenantId: T,
        space: "marketing",
        title: "Venda",
        stage: "WON" as const,
        wonAt: new Date("2030-03-04T15:00:00Z"),
        createdAt: new Date("2030-03-04T15:00:00Z"),
      })),
      {
        tenantId: T,
        space: "marketing",
        title: "Venda de hoje",
        stage: "WON" as const,
        wonAt: new Date("2030-03-15T13:00:00Z"),
        createdAt: new Date("2030-03-15T13:00:00Z"),
      },
    ],
  });
  ids.sales = (await create(SCOPE, "SALES_COUNT", 120)).id;
  ids.leads = (await create(SCOPE, "NEW_LEADS", 1_200)).id;
  ids.revenue = (await create(SCOPE, "REVENUE_RECEIVED", 12_000_000)).id;
  ids.hours = (await create(SCOPE, "HOURS_BILLABLE", 160 * 60 * 12)).id;
  ids.value = (await create(SCOPE, "BILLABLE_VALUE", 6_000_000)).id;
  // Fora do lote: arquivada, ano anterior, outro espaço, outro tenant.
  ids.proposals = (await create(SCOPE, "PROPOSALS_SENT", 240)).id;
  await archiveGoal(SCOPE, ids.proposals, { version: 1 }, CRIACAO);
  await create(SCOPE, "PROPOSALS_SENT", 100, 2029);
  await create({ tenantId: T, space: "myfamily" }, "NEW_LEADS", 600);
  await create(
    { tenantId: OUTRO_TENANT, space: "marketing" },
    "SALES_COUNT",
    9,
  );
});

afterAll(async () => {
  const tenants = [T, OUTRO_TENANT];
  const goals = (
    await prisma.goal.findMany({
      where: { tenantId: { in: tenants } },
      select: { id: true },
    })
  ).map((g) => g.id);
  await prisma.goalRevision.deleteMany({ where: { goalId: { in: goals } } });
  await prisma.goalMonth.deleteMany({ where: { goalId: { in: goals } } });
  await prisma.goal.deleteMany({ where: { id: { in: goals } } });
  await prisma.deal.deleteMany({ where: { tenantId: { in: tenants } } });
  await prisma.userActivityEvent.deleteMany({
    where: { tenantId: { in: tenants } },
  });
});

describe("lote de metas do mês", () => {
  it("(16) admin: todas as metas ativas do espaço no ano corrente, com o formato do briefing", async () => {
    const result = await overview();
    expect(result.asOf).toEqual({
      todayKey: "2030-03-15",
      timeZone: TZ,
      year: 2030,
      month: 3,
    });
    expect(await metrics()).toEqual([
      "BILLABLE_VALUE",
      "HOURS_BILLABLE",
      "NEW_LEADS",
      "REVENUE_RECEIVED",
      "SALES_COUNT",
    ]);
    const vendas = result.goals.find((g) => g.metric === "SALES_COUNT")!;
    expect(Object.keys(vendas).sort()).toEqual(
      [
        "dayType",
        "expectedBps",
        "forecast",
        "gap",
        "goalId",
        "label",
        "metric",
        "month",
        "originalTarget",
        "percentBps",
        "realized",
        "remaining",
        "requiredPerDay",
        "requiredTarget",
        "status",
        "today",
        "unit",
        "week",
        "year",
      ].sort(),
    );
    expect(vendas).toMatchObject({
      goalId: ids.sales,
      year: 2030,
      month: 3,
      unit: "COUNT",
      realized: 3,
      originalTarget: 10,
    });
    // Mesmo número da API individual: o lote não recalcula nada à parte.
    expect(vendas.today).toMatchObject({ state: "OPEN", done: 1 });
    // 11 dos 21 dias úteis já decorreram: marcador de ritmo vindo do servidor.
    expect(vendas.expectedBps).toBe(Math.floor((11 * 10_000) / 21));
  });

  it("(17)(18) colaborador: só contagem sem R$ — nem valor, nem horas, e o lote não falha", async () => {
    const result = await overview(SEM_FINANCEIRO);
    expect(result.goals.map((g) => g.metric).sort()).toEqual([
      "NEW_LEADS",
      "SALES_COUNT",
    ]);
    const bruto = JSON.stringify(result);
    expect(bruto).not.toContain("REVENUE_RECEIVED");
    expect(bruto).not.toContain("BILLABLE_VALUE");
    expect(bruto).not.toContain("HOURS_BILLABLE");
  });

  it("(18) a métrica financeira nem é apurada para quem não pode vê-la", async () => {
    vi.mocked(collectTimeItems).mockClear();
    await overview(SEM_FINANCEIRO);
    expect(vi.mocked(collectTimeItems)).not.toHaveBeenCalled();
  });

  it("(19)(20) outro tenant e outro espaço não vazam", async () => {
    const outro = await overview(FINANCEIRO, {
      tenantId: OUTRO_TENANT,
      space: "marketing",
    });
    expect(outro.goals.map((g) => g.metric)).toEqual(["SALES_COUNT"]);
    expect(outro.goals[0].goalId).not.toBe(ids.sales);
    const family = await overview(FINANCEIRO, {
      tenantId: T,
      space: "myfamily",
    });
    expect(family.goals.map((g) => g.metric)).toEqual(["NEW_LEADS"]);
    expect(
      family.goals.every((g) => !Object.values(ids).includes(g.goalId)),
    ).toBe(true);
  });

  it("(21) arquivada e ano anterior ficam de fora", async () => {
    const result = await overview();
    expect(result.goals.some((g) => g.metric === "PROPOSALS_SENT")).toBe(false);
    expect(result.goals.every((g) => g.year === 2030)).toBe(true);
  });

  it("espaço sem metas (Particular) devolve lista vazia, sem erro", async () => {
    const result = await overview(FINANCEIRO, {
      tenantId: T,
      space: "particular",
    });
    expect(result.goals).toEqual([]);
  });

  it("sem nenhuma meta: lista vazia", async () => {
    const result = await overview(FINANCEIRO, {
      tenantId: `vazio-${run}`,
      space: "marketing",
    });
    expect(result.goals).toEqual([]);
  });

  it("(22) duas metas de horas compartilham a coleta: o lote custa o mesmo que uma só", async () => {
    // Só a de horas (contagem de referência).
    vi.mocked(collectTimeItems).mockClear();
    const so = `${T}-so-horas`;
    await create(
      { tenantId: so, space: "marketing" },
      "HOURS_BILLABLE",
      96_000,
    );
    await overview(FINANCEIRO, { tenantId: so, space: "marketing" });
    const umaMeta = vi.mocked(collectTimeItems).mock.calls.length;
    expect(umaMeta).toBeGreaterThan(0);

    // Horas + valor: a mesma coleta serve as duas.
    vi.mocked(collectTimeItems).mockClear();
    const duas = `${T}-duas`;
    await create(
      { tenantId: duas, space: "marketing" },
      "HOURS_BILLABLE",
      96_000,
    );
    await create(
      { tenantId: duas, space: "marketing" },
      "BILLABLE_VALUE",
      6_000_000,
    );
    await overview(FINANCEIRO, { tenantId: duas, space: "marketing" });
    expect(vi.mocked(collectTimeItems).mock.calls.length).toBe(umaMeta);

    await prisma.goalMonth.deleteMany({
      where: { goal: { tenantId: { in: [so, duas] } } },
    });
    await prisma.goalRevision.deleteMany({
      where: { tenantId: { in: [so, duas] } },
    });
    await prisma.goal.deleteMany({ where: { tenantId: { in: [so, duas] } } });
    await prisma.userActivityEvent.deleteMany({
      where: { tenantId: { in: [so, duas] } },
    });
  });

  it("(23) períodos corretos: mês de março, hoje e semana a partir de segunda 11/03", async () => {
    const vendas = (await overview()).goals.find(
      (g) => g.metric === "SALES_COUNT",
    )!;
    // 2 vendas em 04/03 (antes da semana) + 1 hoje: mês = 3, hoje = 1, semana = 1.
    expect(vendas.realized).toBe(3);
    expect(vendas.today).toMatchObject({ done: 1 });
    expect(vendas.week).toMatchObject({ realized: 1 });
  });

  it("(24) resposta sem PII: só agregados e o id da própria meta", async () => {
    const bruto = JSON.stringify(await overview());
    for (const proibido of [
      "tenantId",
      "createdById",
      "changedBy",
      "email",
      "clientId",
      "invoice",
      "proposalId",
      "dealId",
      T,
    ]) {
      expect(bruto).not.toContain(proibido);
    }
  });
});
