/**
 * GOLDEN do custo Bolten (5B.0) — congela, centavo a centavo, o que o 4D
 * produz HOJE para um cenário fixo (`testing/bolten-golden.ts`): previsto ao
 * vivo (4D.1), apuração e dias OFF (4D.2), conciliação (4D.2) e margem (4D.3).
 *
 * Os números são LITERAIS, conferidos à mão (contas nos comentários). Nenhuma
 * generalização do 5B (custo por provider, fila genérica, cópia, shadow,
 * cutover) pode mudar um centavo deles. Se este arquivo precisar de edição
 * para passar, a generalização mudou o Bolten — pare e investigue.
 *
 * Tenant isolado (`t-5b0-…`), relógio e fuso injetados, nenhuma chamada
 * externa.
 */

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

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

import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { listBoltenOffPeriods } from "@backend/lib/bolten-acoes/repository";
import {
  closeBoltenCompetence,
  getCompetenceReport,
  reconcileBoltenCompetence,
} from "./bolten-cost-accrual-repository";
import { getBoltenCostForecast } from "./bolten-cost-live";
import { getBoltenMarginReport } from "./bolten-margin-repository";
import {
  executarCicloGolden,
  GOLDEN_APURACAO,
  GOLDEN_CLOSE_NOW,
  GOLDEN_COMPETENCE,
  GOLDEN_FORECAST_TOTAL,
  GOLDEN_LIVE_NOW,
  GOLDEN_OFF_FROM,
  GOLDEN_OFF_UNTIL,
  GOLDEN_REAL_TOTAL,
  GOLDEN_TZ,
  goldenConciliado,
  limparCenariosGolden,
  linhasGravadas,
  montarCenarioGolden,
} from "./testing/bolten-golden";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const tenants: string[] = [];

beforeAll(() => requireTestDatabaseUrl());

afterEach(async () => {
  await limparCenariosGolden(tenants);
  tenants.length = 0;
});

const opts = { now: GOLDEN_CLOSE_NOW, timeZone: GOLDEN_TZ };

describe("golden Bolten (5B.0)", () => {
  it("previsto ao vivo (4D.1): só clientes vinculados, sem dias OFF", async () => {
    const s = await montarCenarioGolden(tenants);
    const forecast = await getBoltenCostForecast(
      s.scope,
      GOLDEN_LIVE_NOW,
      GOLDEN_TZ,
    );

    // Alfa CRM: 3 × 20 × 31 ÷ 31 = 60,00 · Alfa IA: 60,00 (duas origens, uma vez)
    // Beta CRM: 2 × 20 × 24 ÷ 31 = 30,97 · Beta IA: 60 × 27 ÷ 31 = 52,26
    // Receita: Alfa 100 + 200 = 300 · Beta 100×24÷31 = 77,42 + 100×27÷31 = 87,10
    expect(forecast.month.competencia).toBe(GOLDEN_COMPETENCE);
    expect(
      forecast.clients.map((c) => ({
        nome: c.clientName,
        custo: c.boltenCostBRL,
        receita: c.revenueBRL,
        margem: c.marginBRL,
        linhas: c.lines.map((l) => [
          l.featureKey,
          l.units,
          l.activeDays,
          l.forecastCostBRL,
          l.forecastRevenueBRL,
        ]),
      })),
    ).toEqual([
      {
        nome: "Alfa",
        custo: 120,
        receita: 300,
        margem: 180,
        linhas: [
          ["bolten.ai_agent", 1, 31, 60, 200],
          ["bolten.crm", 3, 31, 60, 100],
        ],
      },
      {
        nome: "Beta",
        custo: 83.23,
        receita: 164.52,
        margem: 81.29,
        linhas: [
          ["bolten.ai_agent", 1, 27, 52.26, 87.1],
          ["bolten.crm", 2, 24, 30.97, 77.42],
        ],
      },
    ]);
    expect(forecast.totals).toEqual({
      revenueBRL: 464.52,
      boltenCostBRL: 203.23,
      marginBRL: 261.29,
      clientsWithoutRevenue: 0,
    });
  });

  it("dias OFF (4B → 4D.2): um período fechado, do projeto do cliente", async () => {
    const s = await montarCenarioGolden(tenants);
    expect(
      await listBoltenOffPeriods({ ...s.scope, clientId: s.alfa.clientId }),
    ).toEqual([
      {
        externalProjectId: s.alfa.projectId,
        offFrom: GOLDEN_OFF_FROM,
        offUntil: GOLDEN_OFF_UNTIL,
      },
    ]);
    expect(
      await listBoltenOffPeriods({ ...s.scope, clientId: s.beta.clientId }),
    ).toEqual([]);
  });

  it("apuração ao vivo = apuração congelada no fechamento", async () => {
    const s = await montarCenarioGolden(tenants);
    const live = await getCompetenceReport(s.scope, GOLDEN_COMPETENCE, opts);
    expect(live.status).toBe("EM_ANDAMENTO");
    expect(live.canClose).toBe(true);
    expect(live.summary).toEqual({
      forecastBRL: GOLDEN_FORECAST_TOTAL,
      realBRL: null,
      differenceBRL: null,
      differencePercent: null,
    });
    expect(
      live.lines
        .map((l) => ({
          cliente: l.clientName,
          featureKey: l.featureKey,
          billingMode: l.billingMode,
          unitDays: l.unitDays,
          activeDays: l.activeDays,
          offDays: l.offDays,
          daysInMonth: l.daysInMonth,
          unitCostSnapshot: l.unitCostSnapshot,
          forecastAmount: l.forecastAmount,
          linkEstimated: l.linkEstimated,
        }))
        .sort(
          (a, b) =>
            a.cliente.localeCompare(b.cliente) ||
            a.featureKey.localeCompare(b.featureKey),
        ),
    ).toEqual(GOLDEN_APURACAO);
  });

  it("fechamento, conciliação e congelamento", async () => {
    const s = await montarCenarioGolden(tenants);
    const { closed, reconciled, payableId } = await executarCicloGolden(s);

    expect(closed).toMatchObject({
      competence: GOLDEN_COMPETENCE,
      status: "FECHADO",
      skipped: false,
      lines: 4,
      forecastTotalBRL: GOLDEN_FORECAST_TOTAL,
    });
    expect(reconciled).toMatchObject({
      competence: GOLDEN_COMPETENCE,
      alreadyReconciled: false,
      realTotalBRL: GOLDEN_REAL_TOTAL,
      forecastTotalBRL: GOLDEN_FORECAST_TOTAL,
      payableInvoiceId: payableId,
      lines: 4,
    });
    expect(await linhasGravadas(s.tenantId)).toEqual(goldenConciliado());

    const report = await getCompetenceReport(s.scope, GOLDEN_COMPETENCE, opts);
    expect(report.status).toBe("CONCILIADO");
    // 150 − 127,10 = 22,90 → 22,90 ÷ 127,10 = 18,02 %
    expect(report.summary).toEqual({
      forecastBRL: GOLDEN_FORECAST_TOTAL,
      realBRL: GOLDEN_REAL_TOTAL,
      differenceBRL: 22.9,
      differencePercent: 18.02,
    });

    // Conciliada é imutável: fechar e conciliar de novo não muda nada.
    const again = await closeBoltenCompetence(s.scope, GOLDEN_COMPETENCE, opts);
    expect(again).toMatchObject({ status: "CONCILIADO", skipped: true });
    const reAgain = await reconcileBoltenCompetence(s.scope, GOLDEN_COMPETENCE);
    expect(reAgain.alreadyReconciled).toBe(true);
    expect(await linhasGravadas(s.tenantId)).toEqual(goldenConciliado());
  });

  it("margem (4D.3): estimada e realizada, sem descontar o repasse duas vezes", async () => {
    const s = await montarCenarioGolden(tenants);
    await executarCicloGolden(s);
    const margin = await getBoltenMarginReport(
      s.scope,
      GOLDEN_COMPETENCE,
      {},
      opts,
    );

    // Alfa: 500 − 81,30 − 40 = 378,70 (75,7 %) · real 500 − 95,94 − 40 = 364,06 (72,8 %)
    // Beta: 300 − 45,80 = 254,20 (84,7 %) · real 0 − 54,06 = −54,06 (sem %, receita 0)
    expect(margin.status).toBe("CONCILIADO");
    expect(
      margin.rows.map((r) => ({
        nome: r.clientName,
        plano: r.planKey,
        receitaPrevista: r.revenueExpected,
        receitaRealizada: r.revenueRealized,
        boltenPrevisto: r.boltenForecast,
        boltenReal: r.boltenReal,
        outrosPrevistos: r.otherCostsExpected,
        outrosRealizados: r.otherCostsRealized,
        margemEstimada: r.marginEstimated,
        margemEstimadaPct: r.marginEstimatedPct,
        margemRealizada: r.marginRealized,
        margemRealizadaPct: r.marginRealizedPct,
      })),
    ).toEqual([
      {
        nome: "Alfa",
        plano: "unknown",
        receitaPrevista: 500,
        receitaRealizada: 500,
        boltenPrevisto: 81.3,
        boltenReal: 95.94,
        outrosPrevistos: 40,
        outrosRealizados: 40,
        margemEstimada: 378.7,
        margemEstimadaPct: 75.7,
        margemRealizada: 364.06,
        margemRealizadaPct: 72.8,
      },
      {
        nome: "Beta",
        plano: "unknown",
        receitaPrevista: 300,
        receitaRealizada: 0,
        boltenPrevisto: 45.8,
        boltenReal: 54.06,
        outrosPrevistos: 0,
        outrosRealizados: 0,
        margemEstimada: 254.2,
        margemEstimadaPct: 84.7,
        margemRealizada: -54.06,
        margemRealizadaPct: null,
      },
    ]);
    // Totais: receita 800/500 · Bolten 127,10/150,00 · outros 40/40
    expect(margin.totals).toEqual({
      revenueExpected: 800,
      revenueRealized: 500,
      boltenForecast: 127.1,
      boltenReal: 150,
      otherCostsExpected: 40,
      otherCostsRealized: 40,
      costExpected: 167.1,
      costRealized: 190,
      marginEstimated: 632.9,
      marginEstimatedPct: 79.1,
      marginRealized: 310,
      marginRealizedPct: 62,
      clients: 2,
      clientsWithoutRevenue: 0,
    });
  });
});
