import { describe, it, expect } from "vitest";
import {
  VARIABLE_EXPENSE_CATEGORIES,
  VARIABLE_EXPENSE_TABS,
  computeBudgetSummary,
  computeMonthPlanning,
  findVariableExpenseTab,
  resolveBudget,
  variableBudgetRemaining,
} from "./gastos-variaveis";
import { getSpace } from "@backend/lib/spaces/config";

// Meio-dia local: longe da virada de dia em qualquer fuso razoável.
const dia = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12);

describe("abas de Gastos Variáveis", () => {
  it("toda categoria de aba existe nas categorias do Particular", () => {
    const categorias = getSpace("particular").categories ?? [];
    for (const t of VARIABLE_EXPENSE_TABS) {
      expect(categorias).toContain(t.category);
    }
  });

  it("Alimentação / Mercado e Lazer usam as categorias que já existiam", () => {
    expect(findVariableExpenseTab("alimentacao")?.category).toBe("Alimentação");
    expect(findVariableExpenseTab("lazer")?.category).toBe("Lazer");
  });

  it("Farmácia tem aba própria; Saúde não vira aba (Feature-008)", () => {
    expect(findVariableExpenseTab("farmacia")).toMatchObject({
      label: "Farmácia",
      category: "Farmácia",
    });
    expect(VARIABLE_EXPENSE_CATEGORIES).not.toContain("Saúde");
  });

  it("slug desconhecido não vira aba", () => {
    expect(findVariableExpenseTab("transporte")).toBeUndefined();
    expect(findVariableExpenseTab(undefined)).toBeUndefined();
  });
});

describe("resolveBudget", () => {
  it("sem linha nenhuma: sem orçamento", () => {
    expect(resolveBudget([], 2026, 11)).toEqual({
      amount: null,
      source: null,
      inherited: false,
    });
  });

  it("linha do próprio mês não é herdada", () => {
    const r = resolveBudget([{ year: 2026, month: 11, amount: 500 }], 2026, 11);
    expect(r).toEqual({
      amount: 500,
      source: { year: 2026, month: 11 },
      inherited: false,
    });
  });

  it("mês sem linha repete o último valor definido, inclusive atravessando o ano", () => {
    const rows = [
      { year: 2026, month: 3, amount: 300 },
      { year: 2026, month: 9, amount: 450 },
    ];
    expect(resolveBudget(rows, 2027, 2)).toEqual({
      amount: 450,
      source: { year: 2026, month: 9 },
      inherited: true,
    });
    expect(resolveBudget(rows, 2026, 5).amount).toBe(300);
  });

  it("linha de mês posterior ao pedido é ignorada", () => {
    const rows = [{ year: 2026, month: 12, amount: 900 }];
    expect(resolveBudget(rows, 2026, 11).amount).toBeNull();
  });

  it("valor nulo interrompe a herança", () => {
    const rows = [
      { year: 2026, month: 1, amount: 300 },
      { year: 2026, month: 6, amount: null },
    ];
    expect(resolveBudget(rows, 2026, 8)).toEqual({
      amount: null,
      source: { year: 2026, month: 6 },
      inherited: true,
    });
    expect(resolveBudget(rows, 2026, 5).amount).toBe(300);
  });
});

describe("computeBudgetSummary", () => {
  it("sem orçamento devolve só o total", () => {
    expect(
      computeBudgetSummary({
        spent: 123.456,
        budget: null,
        year: 2026,
        month: 11,
        today: dia(2026, 11, 10),
      }),
    ).toEqual({
      spent: 123.46,
      budget: null,
      remaining: null,
      percent: null,
      over: false,
      daysLeft: null,
      dailyLimit: null,
      weeklyLimit: null,
    });
  });

  it("meio do mês atual: conta de hoje ao fim do mês, hoje incluído", () => {
    // Novembro tem 30 dias; do dia 21 ao 30 são 10 dias.
    const s = computeBudgetSummary({
      spent: 400,
      budget: 600,
      year: 2026,
      month: 11,
      today: dia(2026, 11, 21),
    });
    expect(s.remaining).toBe(200);
    expect(s.percent).toBe(66.7);
    expect(s.over).toBe(false);
    expect(s.daysLeft).toBe(10);
    expect(s.dailyLimit).toBe(20);
    expect(s.weeklyLimit).toBe(140);
  });

  it("último dia do mês: o saldo inteiro vale para hoje e a semana é um dia", () => {
    const s = computeBudgetSummary({
      spent: 50,
      budget: 80,
      year: 2026,
      month: 10,
      today: dia(2026, 10, 31),
    });
    expect(s.daysLeft).toBe(1);
    expect(s.dailyLimit).toBe(30);
    expect(s.weeklyLimit).toBe(30);
  });

  it("mês passado: sem limite", () => {
    const s = computeBudgetSummary({
      spent: 100,
      budget: 300,
      year: 2026,
      month: 9,
      today: dia(2026, 11, 1),
    });
    expect(s.remaining).toBe(200);
    expect(s.daysLeft).toBe(0);
    expect(s.dailyLimit).toBeNull();
    expect(s.weeklyLimit).toBeNull();
  });

  it("mês futuro: usa todos os dias do mês", () => {
    const s = computeBudgetSummary({
      spent: 0,
      budget: 310,
      year: 2026,
      month: 12,
      today: dia(2026, 11, 20),
    });
    expect(s.daysLeft).toBe(31);
    expect(s.dailyLimit).toBe(10);
    expect(s.weeklyLimit).toBe(70);
  });

  it("estouro: saldo negativo, percentual acima de 100 e limite zero", () => {
    const s = computeBudgetSummary({
      spent: 750,
      budget: 500,
      year: 2026,
      month: 11,
      today: dia(2026, 11, 15),
    });
    expect(s.over).toBe(true);
    expect(s.remaining).toBe(-250);
    expect(s.percent).toBe(150);
    expect(s.dailyLimit).toBe(0);
    expect(s.weeklyLimit).toBe(0);
  });

  it("gastar exatamente o orçamento não é estouro", () => {
    const s = computeBudgetSummary({
      spent: 500,
      budget: 500,
      year: 2026,
      month: 11,
      today: dia(2026, 11, 15),
    });
    expect(s.over).toBe(false);
    expect(s.percent).toBe(100);
  });

  it("orçamento zero com gasto é estouro", () => {
    const s = computeBudgetSummary({
      spent: 10,
      budget: 0,
      year: 2026,
      month: 11,
      today: dia(2026, 11, 15),
    });
    expect(s.over).toBe(true);
    expect(s.percent).toBe(100);
  });
});

describe("variableBudgetRemaining (Feature-008)", () => {
  it("soma só o saldo positivo das abas com orçamento", () => {
    expect(
      variableBudgetRemaining([
        { remaining: 1636.68 }, // dentro do orçamento
        { remaining: -50 }, // estourada: não desconta das outras
        { remaining: null }, // sem orçamento
        { remaining: 0.1 },
        { remaining: 0.2 },
      ]),
    ).toBe(1636.98);
  });

  it("nenhuma aba com orçamento: zero", () => {
    expect(variableBudgetRemaining([])).toBe(0);
    expect(variableBudgetRemaining([{ remaining: null }])).toBe(0);
  });
});

describe("computeMonthPlanning (Feature-008)", () => {
  it("falta pagar ganha o restante; planejado = pago + falta pagar; sobra = receitas − planejado", () => {
    expect(
      computeMonthPlanning({
        totalPago: 553.32,
        totalAPagar: 1950,
        receitas: 10500,
        orcamentoRestante: 1636.68,
      }),
    ).toEqual({
      orcamentoRestante: 1636.68,
      faltaPagar: 3586.68,
      planejado: 4140,
      receitas: 10500,
      sobra: 6360,
    });
  });

  it("mês no vermelho: sobra negativa", () => {
    expect(
      computeMonthPlanning({
        totalPago: 900,
        totalAPagar: 400,
        receitas: 1000,
        orcamentoRestante: 200,
      }).sobra,
    ).toBe(-500);
  });
});
