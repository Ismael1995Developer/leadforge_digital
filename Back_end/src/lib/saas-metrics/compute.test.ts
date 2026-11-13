import { describe, expect, it } from "vitest";
import { computeSaasMetrics } from "./compute";
import type { SaasMetricsContract } from "./types";

const NOW = new Date("2026-11-15T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);

function contract(
  over: Partial<SaasMetricsContract> = {},
): SaasMetricsContract {
  return {
    id: "c1",
    organizationId: "org1",
    organizationName: "Oficina A",
    packageCode: "plus",
    monthlyCents: 4900,
    status: "active",
    startedAt: ago(100),
    endedAt: null,
    simulated: false,
    ...over,
  };
}

const run = (
  contracts: SaasMetricsContract[],
  charges: { amountCents: number; status: string; dueAt: Date }[] = [],
) => computeSaasMetrics({ contracts, charges, now: NOW });

describe("MRR e ARR", () => {
  it("soma só quem ainda paga e ARR é MRR × 12", () => {
    const m = run([
      contract({ id: "1", monthlyCents: 4900 }),
      contract({
        id: "2",
        organizationId: "o2",
        packageCode: "premium",
        monthlyCents: 9900,
        status: "past_due",
      }),
      contract({
        id: "3",
        organizationId: "o3",
        monthlyCents: 4900,
        status: "cancel_at_period_end",
      }),
      contract({
        id: "4",
        organizationId: "o4",
        monthlyCents: 4900,
        status: "suspended",
      }),
      contract({
        id: "5",
        organizationId: "o5",
        monthlyCents: 4900,
        status: "read_only",
      }),
      contract({
        id: "6",
        organizationId: "o6",
        monthlyCents: 4900,
        status: "ended",
        endedAt: ago(5),
      }),
    ]);
    expect(m.mrrCents).toBe(4900 + 9900 + 4900);
    expect(m.arrCents).toBe(m.mrrCents * 12);
    expect(m.payingOrganizations).toBe(3);
    expect(m.byPackage).toEqual({
      free: { count: 0, mrrCents: 0 },
      plus: { count: 2, mrrCents: 9800 },
      premium: { count: 1, mrrCents: 9900 },
    });
    expect(m.arpaCents).toBe(Math.round(m.mrrCents / 3));
  });

  it("contrato sem preço na versão não entra no MRR", () => {
    const m = run([contract({ monthlyCents: null })]);
    expect(m.mrrCents).toBe(0);
    expect(m.payingOrganizations).toBe(0);
    expect(m.arpaCents).toBeNull();
  });

  it("sem contrato nenhum: tudo zero e percentuais nulos, nunca NaN", () => {
    const m = run([]);
    expect(m).toMatchObject({
      mrrCents: 0,
      arrCents: 0,
      mrrChangePercent: null,
      arpaCents: null,
      churn: { logoPercent: null, revenuePercent: null, startCount: 0 },
      simulated: false,
    });
    expect(JSON.stringify(m)).not.toMatch(/NaN|Infinity/);
  });

  it("uma organização com dois produtos conta uma vez em quem paga", () => {
    const m = run([
      contract({ id: "1" }),
      contract({ id: "2", packageCode: "premium", monthlyCents: 9900 }),
    ]);
    expect(m.payingOrganizations).toBe(1);
    expect(m.mrrCents).toBe(14800);
  });
});

describe("churn", () => {
  it("conta os encerrados na janela sobre quem existia no início", () => {
    const m = run([
      contract({ id: "fica", organizationId: "a" }),
      contract({
        id: "saiu",
        organizationId: "b",
        status: "ended",
        endedAt: ago(10),
        monthlyCents: 9900,
        packageCode: "premium",
      }),
      contract({ id: "novo", organizationId: "c", startedAt: ago(5) }), // nasceu depois do início: fora da base
      contract({
        id: "antigo",
        organizationId: "d",
        status: "ended",
        startedAt: ago(200),
        endedAt: ago(90),
      }), // acabou antes da janela
    ]);
    expect(m.churn.startCount).toBe(2);
    expect(m.churn.churnedCount).toBe(1);
    expect(m.churn.logoPercent).toBe(50);
    expect(m.churn.churnedMrrCents).toBe(9900);
    expect(m.churn.revenuePercent).toBe(
      Math.round((9900 / (4900 + 9900)) * 1000) / 10,
    );
  });

  it("sem base no início o churn é nulo, não zero", () => {
    const m = run([contract({ startedAt: ago(2) })]);
    expect(m.churn.logoPercent).toBeNull();
    expect(m.churn.revenuePercent).toBeNull();
  });

  it("a variação do MRR compara com o início da janela", () => {
    const m = run([
      contract({ id: "base", organizationId: "a" }), // 4900 no início e agora
      contract({
        id: "novo",
        organizationId: "b",
        startedAt: ago(5),
        monthlyCents: 4900,
      }),
    ]);
    expect(m.mrrStartCents).toBe(4900);
    expect(m.mrrCents).toBe(9800);
    expect(m.mrrChangePercent).toBe(100);
  });
});

describe("crescimento e inadimplência", () => {
  it("contratos novos por mês, 6 meses, do mais antigo ao atual", () => {
    const m = run([
      contract({ id: "1", startedAt: new Date("2026-11-02T00:00:00Z") }),
      contract({ id: "2", startedAt: new Date("2026-11-10T00:00:00Z") }),
      contract({ id: "3", startedAt: new Date("2026-09-20T00:00:00Z") }),
      contract({ id: "4", startedAt: new Date("2025-01-01T00:00:00Z") }), // fora dos 6 meses
    ]);
    expect(m.growth.map((g) => g.month)).toEqual([
      "2026-06",
      "2026-07",
      "2026-08",
      "2026-09",
      "2026-10",
      "2026-11",
    ]);
    expect(m.growth.map((g) => g.newContracts)).toEqual([0, 0, 0, 1, 0, 2]);
  });

  it("cruza o ano sem quebrar", () => {
    const m = computeSaasMetrics({
      contracts: [],
      charges: [],
      now: new Date("2027-02-10T00:00:00Z"),
    });
    expect(m.growth.map((g) => g.month)).toEqual([
      "2026-09",
      "2026-10",
      "2026-11",
      "2026-12",
      "2027-01",
      "2027-02",
    ]);
  });

  it("inadimplência: contratos em atraso e só cobrança ABERTA já vencida", () => {
    const m = run(
      [
        contract({ id: "1", status: "past_due" }),
        contract({ id: "2", organizationId: "b", status: "suspended" }),
        contract({ id: "3", organizationId: "c" }),
      ],
      [
        { amountCents: 4900, status: "open", dueAt: ago(3) },
        {
          amountCents: 9900,
          status: "open",
          dueAt: new Date(NOW.getTime() + DAY),
        }, // ainda não venceu
        { amountCents: 1000, status: "paid", dueAt: ago(10) },
      ],
    );
    expect(m.delinquency).toEqual({
      contracts: 2,
      overdueCharges: 1,
      overdueCents: 4900,
    });
  });
});

describe("selo, receita por organização, IA e margem", () => {
  it("marca simulado quando algum contrato é concessão de teste", () => {
    expect(run([contract({ simulated: true })]).simulated).toBe(true);
    expect(run([contract({ simulated: false })]).simulated).toBe(false);
  });

  it("receita por organização, do maior para o menor, só de quem paga", () => {
    const m = run([
      contract({
        id: "1",
        organizationId: "a",
        organizationName: "Beta",
        monthlyCents: 4900,
      }),
      contract({
        id: "2",
        organizationId: "b",
        organizationName: "Alfa",
        monthlyCents: 9900,
        packageCode: "premium",
      }),
      contract({
        id: "3",
        organizationId: "c",
        organizationName: "Cinza",
        status: "suspended",
      }),
    ]);
    expect(m.revenuePerOrganization.map((r) => r.organizationName)).toEqual([
      "Alfa",
      "Beta",
    ]);
  });

  it("IA custa zero por política e a margem não é inventada", () => {
    const m = run([contract()]);
    expect(m.aiCostCents).toBe(0);
    expect(m.marginPercent).toBeNull();
  });
});
