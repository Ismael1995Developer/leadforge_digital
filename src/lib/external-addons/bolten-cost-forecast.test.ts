import { describe, expect, it } from "vitest";
import {
  activeDaysOfMonth,
  computeBoltenCostForecast,
  daysInCalendarMonth,
  estimateMargin,
  forecastMonthFor,
  prorateMonthlyAmount,
  type ForecastEntitlementInput,
  type ForecastToolInput,
} from "./bolten-cost-forecast";

const TZ = "America/Sao_Paulo";

const TOOLS: ForecastToolInput[] = [
  {
    featureKey: "bolten.crm",
    commercialName: "CRM (por usuário)",
    billingMode: "PER_UNIT_MONTHLY",
    unitCostBRL: 20,
  },
  {
    featureKey: "bolten.ai_agent",
    commercialName: "Agente de IA",
    billingMode: "PER_CLIENT_MONTHLY",
    unitCostBRL: 60,
  },
  {
    featureKey: "bolten.social",
    commercialName: "Social",
    billingMode: "PER_CLIENT_MONTHLY",
    unitCostBRL: 10,
  },
];

const OUTUBRO = forecastMonthFor(new Date("2026-10-13T15:00:00Z"), TZ);

function entitlement(
  patch: Partial<ForecastEntitlementInput> = {},
): ForecastEntitlementInput {
  return {
    clientId: "c1",
    clientName: "Cliente 1",
    featureKey: "bolten.ai_agent",
    quantity: 1,
    startedAt: new Date("2026-09-01T12:00:00Z"),
    endedAt: null,
    attributedMonthlyPrice: 150,
    ...patch,
  };
}

function forecast(
  entitlements: ForecastEntitlementInput[],
  month = OUTUBRO,
  tools = TOOLS,
) {
  return computeBoltenCostForecast({
    month,
    timeZone: TZ,
    tools,
    entitlements,
  });
}

describe("competência e calendário", () => {
  it("dias do mês: fevereiro 28 e 29 (bissexto)", () => {
    expect(daysInCalendarMonth(2026, 2)).toBe(28);
    expect(daysInCalendarMonth(2028, 2)).toBe(29);
    expect(daysInCalendarMonth(2026, 10)).toBe(31);
    expect(daysInCalendarMonth(2026, 11)).toBe(30);
  });

  it("a competência é a do fuso da operação, não a do servidor (UTC)", () => {
    // 01/11 01:00 UTC ainda é 31/10 22:00 em São Paulo.
    const month = forecastMonthFor(new Date("2026-11-01T01:00:00Z"), TZ);
    expect(month.competencia).toBe("2026-10");
    expect(month.daysInMonth).toBe(31);
    expect(
      forecastMonthFor(new Date("2026-11-01T01:00:00Z"), "UTC").competencia,
    ).toBe("2026-11");
  });
});

describe("pró-rata", () => {
  it("mês cheio cobra o valor mensal inteiro", () => {
    expect(prorateMonthlyAmount(60, 31, 31)).toBe(60);
    const [row] = forecast([entitlement()]).clients;
    expect(row.lines[0]).toMatchObject({ activeDays: 31, forecastCostBRL: 60 });
  });

  it("início no meio do mês conta o dia de início", () => {
    // Início em 16/10: dias 16..31 = 16 dias → 60 × 16 / 31.
    const [row] = forecast([
      entitlement({ startedAt: new Date("2026-10-16T15:00:00Z") }),
    ]).clients;
    expect(row.lines[0].activeDays).toBe(16);
    expect(row.lines[0].forecastCostBRL).toBe(30.97);
  });

  it("término no meio do mês NÃO conta o dia de término", () => {
    // Termina em 11/10: dias 1..10 = 10 dias → 60 × 10 / 31.
    const [row] = forecast([
      entitlement({ endedAt: new Date("2026-10-11T15:00:00Z") }),
    ]).clients;
    expect(row.lines[0].activeDays).toBe(10);
    expect(row.lines[0].forecastCostBRL).toBe(19.35);
  });

  it("fevereiro de 28 dias: mês cheio e meio mês", () => {
    const fev = forecastMonthFor(new Date("2027-02-10T15:00:00Z"), TZ);
    expect(fev.daysInMonth).toBe(28);
    const [cheio] = forecast([entitlement()], fev).clients;
    expect(cheio.lines[0].forecastCostBRL).toBe(60);
    const [meio] = forecast(
      [entitlement({ startedAt: new Date("2027-02-15T15:00:00Z") })],
      fev,
    ).clients;
    // 15..28 = 14 dias de 28 = metade exata.
    expect(meio.lines[0].forecastCostBRL).toBe(30);
  });

  it("fevereiro bissexto usa 29 dias", () => {
    const fev = forecastMonthFor(new Date("2028-02-10T15:00:00Z"), TZ);
    const [row] = forecast(
      [entitlement({ startedAt: new Date("2028-02-16T15:00:00Z") })],
      fev,
    ).clients;
    expect(row.lines[0]).toMatchObject({ activeDays: 14, daysInMonth: 29 });
    expect(row.lines[0].forecastCostBRL).toBe(28.97);
  });

  it("fuso: início às 22h de 15/10 em São Paulo conta o dia 15, não o 16", () => {
    // 16/10 01:00 UTC = 15/10 22:00 em São Paulo.
    const startedAt = new Date("2026-10-16T01:00:00Z");
    expect(
      activeDaysOfMonth({ startedAt, endedAt: null }, OUTUBRO, TZ),
    ).toHaveLength(17);
    expect(
      activeDaysOfMonth({ startedAt, endedAt: null }, OUTUBRO, "UTC"),
    ).toHaveLength(16);
  });

  it("vigência que termina antes do mês ou começa depois não gera custo", () => {
    const result = forecast([
      entitlement({ endedAt: new Date("2026-10-01T15:00:00Z") }),
      entitlement({
        clientId: "c2",
        startedAt: new Date("2026-11-02T15:00:00Z"),
      }),
    ]);
    expect(result.clients).toEqual([]);
    expect(result.totals.boltenCostBRL).toBe(0);
  });

  it("valor mensal zero, negativo ou inválido não gera custo", () => {
    expect(prorateMonthlyAmount(0, 10, 31)).toBe(0);
    expect(prorateMonthlyAmount(-5, 10, 31)).toBe(0);
    expect(prorateMonthlyAmount(Number.NaN, 10, 31)).toBe(0);
    expect(prorateMonthlyAmount(60, 0, 31)).toBe(0);
  });
});

describe("CRM por usuário", () => {
  it("soma a quantity dos entitlements ativos", () => {
    const [row] = forecast([
      entitlement({
        featureKey: "bolten.crm",
        quantity: 3,
        attributedMonthlyPrice: 90,
      }),
      entitlement({
        featureKey: "bolten.crm",
        quantity: 2,
        attributedMonthlyPrice: 60,
      }),
    ]).clients;
    expect(row.lines).toHaveLength(1);
    expect(row.lines[0]).toMatchObject({
      units: 5,
      unitCostBRL: 20,
      forecastCostBRL: 100,
      forecastRevenueBRL: 150,
    });
  });

  it("usuário adicionado no meio do mês entra em pró-rata", () => {
    const [row] = forecast([
      entitlement({ featureKey: "bolten.crm", quantity: 2 }),
      entitlement({
        featureKey: "bolten.crm",
        quantity: 1,
        startedAt: new Date("2026-10-16T15:00:00Z"),
      }),
    ]).clients;
    // 2 × 20 + 1 × 20 × 16/31 = 40 + 10.32
    expect(row.lines[0].units).toBe(3);
    expect(row.lines[0].forecastCostBRL).toBe(50.32);
  });
});

describe("ferramenta por projeto", () => {
  it("origens duplicadas do mesmo entitlement contam o cliente uma vez", () => {
    const [row] = forecast([
      entitlement({ attributedMonthlyPrice: 100 }),
      entitlement({ attributedMonthlyPrice: 50 }),
    ]).clients;
    expect(row.lines).toHaveLength(1);
    expect(row.lines[0]).toMatchObject({
      units: 1,
      forecastCostBRL: 60,
      forecastRevenueBRL: 150,
    });
  });

  it("a quantity não multiplica o custo por projeto", () => {
    const [row] = forecast([entitlement({ quantity: 4 })]).clients;
    expect(row.lines[0]).toMatchObject({ units: 1, forecastCostBRL: 60 });
  });

  it("origens com vigências sobrepostas não cobram o mesmo dia duas vezes", () => {
    const [row] = forecast([
      entitlement({ endedAt: new Date("2026-10-21T15:00:00Z") }), // 1..20
      entitlement({ startedAt: new Date("2026-10-11T15:00:00Z") }), // 11..31
    ]).clients;
    // União = 31 dias, não 20 + 21.
    expect(row.lines[0].activeDays).toBe(31);
    expect(row.lines[0].forecastCostBRL).toBe(60);
  });

  it("ferramentas diferentes do mesmo cliente são linhas separadas", () => {
    const [row] = forecast([
      entitlement({ featureKey: "bolten.ai_agent" }),
      entitlement({ featureKey: "bolten.social", attributedMonthlyPrice: 40 }),
    ]).clients;
    expect(row.lines.map((l) => l.featureKey).sort()).toEqual([
      "bolten.ai_agent",
      "bolten.social",
    ]);
    expect(row.boltenCostBRL).toBe(70);
  });

  it("feature fora do catálogo Bolten é ignorada", () => {
    const result = forecast([entitlement({ featureKey: "postiz.social" })]);
    expect(result.clients).toEqual([]);
  });
});

describe("margem estimada", () => {
  it("receita − custo Bolten − outros custos", () => {
    expect(
      estimateMargin({
        revenueBRL: 200,
        boltenCostBRL: 60,
        otherKnownCostsBRL: 40,
      }),
    ).toMatchObject({ marginBRL: 100, marginPercent: 50 });
  });

  it("receita zero: margem negativa e percentual nulo, sem divisão por zero", () => {
    const margin = estimateMargin({ revenueBRL: 0, boltenCostBRL: 60 });
    expect(margin.marginBRL).toBe(-60);
    expect(margin.marginPercent).toBeNull();
  });

  it("receita não apurada não vira zero: margem nula", () => {
    const margin = estimateMargin({ revenueBRL: null, boltenCostBRL: 60 });
    expect(margin.marginBRL).toBeNull();
    expect(margin.marginPercent).toBeNull();
    expect(margin.boltenCostBRL).toBe(60);
  });

  it("cliente com receita parcial não tem margem; entra na contagem de sem receita", () => {
    const result = forecast([
      entitlement({ attributedMonthlyPrice: null }),
      entitlement({
        clientId: "c2",
        clientName: "Cliente 2",
        attributedMonthlyPrice: 150,
      }),
    ]);
    const c1 = result.clients.find((c) => c.clientId === "c1")!;
    expect(c1.marginBRL).toBeNull();
    expect(c1.revenueIncomplete).toBe(true);
    expect(result.totals).toMatchObject({
      revenueBRL: 150,
      boltenCostBRL: 120,
      marginBRL: 90,
      clientsWithoutRevenue: 1,
    });
  });

  it("a receita acompanha o mesmo pró-rata do custo", () => {
    const [row] = forecast([
      entitlement({
        startedAt: new Date("2026-10-16T15:00:00Z"),
        attributedMonthlyPrice: 155,
      }),
    ]).clients;
    // 155 × 16/31 = 80; custo 60 × 16/31 = 30,97.
    expect(row.revenueBRL).toBe(80);
    expect(row.marginBRL).toBe(49.03);
  });

  it("outros custos conhecidos entram por cliente", () => {
    const result = computeBoltenCostForecast({
      month: OUTUBRO,
      timeZone: TZ,
      tools: TOOLS,
      entitlements: [entitlement()],
      otherKnownCostsByClient: new Map([["c1", 30]]),
    });
    expect(result.clients[0]).toMatchObject({
      otherKnownCostsBRL: 30,
      marginBRL: 60,
    });
  });
});
