/**
 * Progresso de meta (GOALS.3) contra o Postgres real de TESTE: Goal +
 * GoalMonth + adaptador + motor. `now` e calendário explícitos — nada depende
 * do dia em que o teste roda.
 *
 * Março/2030 (seg–sex, sem feriado nacional): 21 dias úteis. Em 15/03 (sexta)
 * já decorreram 11, com hoje; restam 11, com hoje; a semana começa em 11/03.
 *
 * Como rodar localmente:
 *   node scripts/run-with-test-env.mjs vitest run src/lib/goals/progress.integration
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
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "@backend/lib/api-errors";
import { collectTimeItems } from "@backend/lib/faturamento-horas/collect";
import type { BusinessWindow } from "@backend/lib/tickets/business-calendar";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { createGoalRun } from "./adapters";
import type { GoalCalendar } from "./calendar";
import { getGoalProgress } from "./progress";
import { archiveGoal, createGoal } from "./repository";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const TZ = "America/Sao_Paulo";
const run = randomUUID().slice(0, 8);
const T = `goals-pg-${run}`;
const SCOPE = { tenantId: T, space: "marketing" };
const WINDOW: BusinessWindow = {
  businessDays: [1, 2, 3, 4, 5],
  businessStart: "08:00",
  businessEnd: "18:00",
  timezone: TZ,
};
const CALENDAR: GoalCalendar = { window: WINDOW, exceptions: [] };
const NOW = new Date("2030-03-15T18:00:00Z"); // 15/03 15:00 local
const CRIACAO = {
  actorId: "ator",
  timezone: TZ,
  now: new Date("2029-12-01T12:00:00-03:00"),
};
const FINANCEIRO = { canReadFinance: true };
const SEM_FINANCEIRO = { canReadFinance: false };

const ids: Record<string, string> = {};

async function vendas(quantas: number, wonAtIso: string) {
  await prisma.deal.createMany({
    data: Array.from({ length: quantas }, () => ({
      tenantId: T,
      space: "marketing",
      title: "Venda",
      stage: "WON" as const,
      wonAt: new Date(wonAtIso),
      createdAt: new Date(wonAtIso),
    })),
  });
}

beforeAll(async () => {
  requireTestDatabaseUrl();
  await vendas(8, "2030-01-15T15:00:00Z");
  await vendas(12, "2030-02-14T15:00:00Z");
  await vendas(2, "2030-03-04T15:00:00Z"); // antes da semana
  await vendas(1, "2030-03-12T15:00:00Z"); // na semana, antes de hoje
  await vendas(1, "2030-03-15T13:00:00Z"); // hoje, 10:00 local

  const create = (
    metric: Parameters<typeof createGoal>[1]["metric"],
    annualTarget: number,
  ) => createGoal(SCOPE, { year: 2030, metric, annualTarget }, CRIACAO);
  ids.sales = (await create("SALES_COUNT", 120)).id;
  ids.leads = (await create("NEW_LEADS", 1_200)).id;
  ids.revenue = (await create("REVENUE_RECEIVED", 12_000_000)).id;
  ids.hours = (await create("HOURS_BILLABLE", 160 * 60 * 12)).id;
  ids.value = (await create("BILLABLE_VALUE", 6_000_000)).id;
});

afterAll(async () => {
  const goals = (
    await prisma.goal.findMany({ where: { tenantId: T }, select: { id: true } })
  ).map((g) => g.id);
  await prisma.goalRevision.deleteMany({ where: { goalId: { in: goals } } });
  await prisma.goalMonth.deleteMany({ where: { goalId: { in: goals } } });
  await prisma.goal.deleteMany({ where: { id: { in: goals } } });
  await prisma.deal.deleteMany({ where: { tenantId: T } });
  await prisma.userActivityEvent.deleteMany({ where: { tenantId: T } });
});

const progresso = (
  goalId: string,
  extra: Partial<Parameters<typeof getGoalProgress>[2]> = {},
  scope = SCOPE,
) =>
  getGoalProgress(scope, goalId, {
    calendar: CALENDAR,
    viewer: FINANCEIRO,
    now: NOW,
    ...extra,
  });

describe("mês aberto: apuração ao vivo + motor", () => {
  it("(11) meta necessária pelo realizado anterior, realizado, hoje, semana, ritmo e projeção", async () => {
    const p = await progresso(ids.sales);
    expect(p.asOf).toEqual({
      todayKey: "2030-03-15",
      timeZone: TZ,
      yearState: "IN_PROGRESS",
    });
    expect(p.month).toMatchObject({
      month: 3,
      originalTarget: 10,
      // (120 − 20 de jan+fev) ÷ 10 meses restantes.
      requiredTarget: 10,
      realized: 4,
      remaining: 6,
      source: "LIVE",
      liveRealized: null,
      days: { totalDays: 21, elapsedDays: 11, remainingDaysIncludingToday: 11 },
    });
    // Hoje: ⌈(10 − 3 antes de hoje) ÷ 11⌉ = 1; já houve 1 venda hoje.
    expect(p.month.today).toEqual({
      state: "OPEN",
      target: 1,
      targetTenths: 7,
      done: 1,
      remaining: 0,
    });
    // Semana 11–15/03: ⌈(10 − 2 antes da semana) × 5 ÷ 15⌉ = 3; feitas 2.
    expect(p.month.week).toMatchObject({
      target: 3,
      realized: 2,
      remaining: 1,
    });
    // 4 em 11 dias úteis × 21 = 7,6 → 76% da meta.
    expect(p.month.forecast).toMatchObject({ kind: "LINEAR", value: 8 });
    expect(p.month.status).toBe("OFF_TRACK");
    expect(p.year).toEqual({
      annualTarget: 120,
      realizedPreviousMonths: 20,
      realizedThroughMonth: 24,
      remaining: 96,
      percentBps: 2000,
      remainingMonths: 10,
      snapshotMonths: [],
      // O ano ainda corre: status anual só com ele encerrado.
      status: null,
    });
  });

  it("ano encerrado: status do ano pelo realizado de jan a dez", async () => {
    const goal = await createGoal(
      SCOPE,
      { year: 2029, metric: "SALES_COUNT", annualTarget: 30 },
      CRIACAO,
    );
    await vendas(5, "2029-06-10T15:00:00Z");
    const p = await progresso(goal.id);
    expect(p.asOf.yearState).toBe("ENDED");
    expect(p.month.month).toBe(12);
    expect(p.year).toMatchObject({
      realizedThroughMonth: 5,
      status: "NOT_ACHIEVED",
    });
  });

  it("receita recebida projeta pela carteira, não linear", async () => {
    const p = await progresso(ids.revenue);
    expect(p.month.forecast.kind).toBe("PORTFOLIO");
  });

  it("a saída é só agregada: nenhum id além do da meta", async () => {
    const p = await progresso(ids.sales);
    const json = JSON.stringify(p);
    expect(json).not.toMatch(/clientId|dealId|invoice|proposalId|tenantId/i);
    expect(p.goal.id).toBe(ids.sales);
  });
});

describe("(12) horas: as duas métricas compartilham a coleta na mesma execução", () => {
  it("uma execução, duas metas de horas: a coleta roda uma vez por janela", async () => {
    vi.mocked(collectTimeItems).mockClear();
    const shared = createGoalRun();
    await progresso(ids.hours, { run: shared });
    const primeira = vi.mocked(collectTimeItems).mock.calls.length;
    expect(primeira).toBeGreaterThan(0);
    await progresso(ids.value, { run: shared });
    expect(vi.mocked(collectTimeItems).mock.calls.length).toBe(primeira);
    // Sem execução compartilhada, a segunda meta coleta de novo.
    await progresso(ids.value);
    expect(vi.mocked(collectTimeItems).mock.calls.length).toBe(primeira * 2);
  });
});

describe("(14) métrica financeira protegida (D8)", () => {
  it("sem Financeiro: R$ recusado; contagem e horas liberadas", async () => {
    for (const id of [ids.revenue, ids.value]) {
      await expect(
        progresso(id, { viewer: SEM_FINANCEIRO }),
      ).rejects.toBeInstanceOf(ForbiddenError);
    }
    await expect(
      progresso(ids.sales, { viewer: SEM_FINANCEIRO }),
    ).resolves.toBeTruthy();
    await expect(
      progresso(ids.hours, { viewer: SEM_FINANCEIRO }),
    ).resolves.toBeTruthy();
  });
});

describe("(13) meta inexistente, arquivada ou fora do escopo", () => {
  it("inexistente e de outro tenant/espaço: não encontrada", async () => {
    await expect(progresso("nao-existe")).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      progresso(
        ids.sales,
        {},
        { tenantId: `outro-${run}`, space: "marketing" },
      ),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      progresso(ids.sales, {}, { tenantId: T, space: "myfamily" }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("arquivada: sem acompanhamento", async () => {
    await archiveGoal(SCOPE, ids.leads, { version: 1 }, CRIACAO);
    await expect(progresso(ids.leads)).rejects.toBeInstanceOf(ConflictError);
  });
});

describe("(10) mês fechado vale pelo snapshot", () => {
  it("fevereiro fechado: o snapshot entra na meta de março e no mês visto; o ao vivo só aparece ao lado", async () => {
    await prisma.goalMonth.updateMany({
      where: { goalId: ids.sales, month: 2 },
      data: {
        closedAt: new Date("2030-03-01T03:00:00Z"),
        realizedAtClose: 50,
        requiredTarget: 11,
      },
    });

    const marco = await progresso(ids.sales);
    // (120 − 8 de jan ao vivo − 50 de fev pelo snapshot) ÷ 10 = 6,2 → 7.
    expect(marco.month.requiredTarget).toBe(7);
    expect(marco.year.realizedPreviousMonths).toBe(58);
    expect(marco.year.snapshotMonths).toEqual([2]);

    const fevereiro = await progresso(ids.sales, { month: 2 });
    expect(fevereiro.month).toMatchObject({
      month: 2,
      source: "SNAPSHOT",
      realized: 50,
      requiredTarget: 11,
      liveRealized: 12,
      status: "EXCEEDED",
    });
    expect(fevereiro.month.requiredPerDay).toEqual({ state: "PERIOD_ENDED" });
    expect(fevereiro.month.week).toBeNull();
  });
});
