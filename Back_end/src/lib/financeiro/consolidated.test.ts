import { describe, expect, it, vi } from "vitest";

// Só as regras puras: a camada de consulta não é exercida aqui.
vi.mock("./stats", () => ({ getFinanceStats: vi.fn() }));
vi.mock("@backend/lib/goals/adapters", () => ({}));
vi.mock("@backend/lib/goals/overview", () => ({}));
vi.mock("@backend/lib/goals/year", () => ({}));
vi.mock("@backend/lib/tickets/calendar-repository", () => ({}));
vi.mock("@backend/lib/empresa/repository", () => ({
  getBusinessHours: vi.fn(),
}));

import {
  previousPeriod,
  resolveConsolidatedSpaces,
  sumFigures,
  toFigures,
  type ConsolidatedFigures,
} from "./consolidated";
import type { FinanceStats } from "./types";

const stats = (over: Partial<FinanceStats> = {}): FinanceStats => ({
  partial: false,
  aReceber: 300,
  recebido: 700.1,
  aPagar: 50,
  pago: 120.2,
  emAtrasoCount: 1,
  emAtrasoTotal: 80,
  saldoPrevisto: 250,
  saldoCaixa: 1000,
  lucroPeriodo: 600,
  lucroAcumulado: 900,
  categoriasSeparadas: [],
  totalPago: 120.2,
  totalAPagar: 50,
  planejamentoMes: null,
  ...over,
});

const figures = (over: Partial<ConsolidatedFigures> = {}) => ({
  ...toFigures(stats(), {
    receivedCashCents: 0,
    billableValueCents: 0,
    billableMinutes: 0,
  }),
  ...over,
});

describe("previousPeriod", () => {
  it("mês anterior, virando o ano em janeiro", () => {
    expect(previousPeriod({ year: 2030, month: 3 })).toEqual({
      year: 2030,
      month: 2,
    });
    expect(previousPeriod({ year: 2030, month: 1 })).toEqual({
      year: 2029,
      month: 12,
    });
  });

  it("ano inteiro compara com o ano anterior", () => {
    expect(previousPeriod({ year: 2030 })).toEqual({ year: 2029 });
  });
});

describe("resolveConsolidatedSpaces", () => {
  it("sem filtro: LeadForge, Ultratech e MyFamily — nunca o Particular", () => {
    expect(resolveConsolidatedSpaces()).toEqual([
      "marketing",
      "solar",
      "myfamily",
    ]);
  });

  it("filtro só restringe DENTRO da lista: Particular e id inventado são ignorados", () => {
    expect(
      resolveConsolidatedSpaces(["myfamily", "particular", "hacker"]),
    ).toEqual(["myfamily"]);
    expect(resolveConsolidatedSpaces(["particular"])).toEqual([]);
  });
});

describe("toFigures", () => {
  it("faturada = em aberto + recebido (competência); caixa e previsto vêm em centavos", () => {
    const f = toFigures(stats(), {
      receivedCashCents: 12345,
      billableValueCents: 5050,
      billableMinutes: 90,
    });
    expect(f).toMatchObject({
      receitaFaturada: 1000.1,
      recebido: 700.1,
      recebidoCaixa: 123.45,
      receitaPrevista: 50.5,
      pendente: 300,
      despesas: 170.2,
      resultado: 600,
      horasFaturaveisMin: 90,
    });
  });
});

describe("sumFigures", () => {
  it("soma campo a campo, sem erro de ponto flutuante", () => {
    const total = sumFigures([
      figures({ recebido: 0.1 }),
      figures({ recebido: 0.2 }),
    ]);
    expect(total.recebido).toBe(0.3);
    expect(total.emAtrasoCount).toBe(2);
    expect(total.saldoCaixa).toBe(2000);
  });

  it("um saldo de caixa ausente (sem permissão) anula o total, não some", () => {
    expect(
      sumFigures([figures(), figures({ saldoCaixa: null })]).saldoCaixa,
    ).toBeNull();
  });

  it("lista vazia é zero", () => {
    expect(sumFigures([]).receitaFaturada).toBe(0);
  });
});
