import { describe, expect, it } from "vitest";
import {
  applyPayment,
  combinePaymentTotals,
  invoiceFinancialState,
  isFuturePaymentDate,
  isPartial,
  paidValueOf,
  paymentFieldsError,
  remainingOf,
} from "./payment";

describe("leituras de um lançamento", () => {
  it("pago sem valor pago registrado vale o total (histórico anterior)", () => {
    const i = { status: "PAID" as const, amount: 1092.27, paidAmount: null };
    expect(paidValueOf(i)).toBe(1092.27);
    expect(remainingOf(i)).toBe(0);
    expect(isPartial(i)).toBe(false);
  });

  it("pendente com parte paga é parcial, com o saldo em aberto", () => {
    const i = { status: "PENDING" as const, amount: 1092.27, paidAmount: 500 };
    expect(paidValueOf(i)).toBe(500);
    expect(remainingOf(i)).toBe(592.27);
    expect(isPartial(i)).toBe(true);
  });

  it("cancelado preserva os valores, mas não conta como pago nem como saldo", () => {
    const i = { status: "CANCELLED" as const, amount: 4000, paidAmount: null };
    expect(paidValueOf(i)).toBe(0);
    expect(remainingOf(i)).toBe(0);
    expect(isPartial(i)).toBe(false);
  });
});

describe("applyPayment — um pagamento pelo diálogo", () => {
  it("sem valor quita o saldo (o clique antigo)", () => {
    expect(applyPayment({ amount: 100, paidAmount: null })).toEqual({
      ok: true,
      paidAmount: 100,
      settles: true,
    });
  });

  it("valor menor que o saldo não quita", () => {
    expect(applyPayment({ amount: 1092.27, paidAmount: null }, 500)).toEqual({
      ok: true,
      paidAmount: 500,
      settles: false,
    });
  });

  it("acumula sobre o parcial e quita quando cobre o total", () => {
    expect(applyPayment({ amount: 1092.27, paidAmount: 500 }, 592.27)).toEqual({
      ok: true,
      paidAmount: 1092.27,
      settles: true,
    });
  });

  it("aceita pagar acima do total (juros/multa)", () => {
    expect(applyPayment({ amount: 100, paidAmount: null }, 102.5)).toEqual({
      ok: true,
      paidAmount: 102.5,
      settles: true,
    });
  });

  it("recusa valor zero", () => {
    expect(applyPayment({ amount: 100, paidAmount: null }, 0)).toEqual({
      ok: false,
      error: "Informe um valor pago maior que zero.",
    });
  });
});

describe("paymentFieldsError — coerência depois de uma edição", () => {
  it("pago com valor pago menor que o total é recusado", () => {
    expect(
      paymentFieldsError({ status: "PAID", amount: 100, paidAmount: 40 }),
    ).toMatch(/Parcial/);
  });

  it("pendente com valor pago cobrindo o total é recusado", () => {
    expect(
      paymentFieldsError({ status: "PENDING", amount: 100, paidAmount: 100 }),
    ).toMatch(/marque o lançamento como pago/);
  });

  it("sem valor pago, ou cancelado, nada a conferir", () => {
    expect(
      paymentFieldsError({ status: "PAID", amount: 100, paidAmount: null }),
    ).toBeNull();
    expect(
      paymentFieldsError({ status: "CANCELLED", amount: 100, paidAmount: 10 }),
    ).toBeNull();
  });

  it("diferença de arredondamento (meio centavo) não vira saldo", () => {
    expect(
      paymentFieldsError({ status: "PAID", amount: 100, paidAmount: 99.996 }),
    ).toBeNull();
  });
});

describe("isFuturePaymentDate", () => {
  const agora = new Date(2026, 9, 8, 22, 0); // 08/10/2026 22h, horário local

  it("hoje e amanhã passam (folga do fuso); depois de amanhã é futuro", () => {
    expect(isFuturePaymentDate("2026-10-08", agora)).toBe(false);
    expect(isFuturePaymentDate("2026-10-09", agora)).toBe(false);
    expect(isFuturePaymentDate("2026-10-10", agora)).toBe(true);
  });

  it("data passada passa", () => {
    expect(isFuturePaymentDate("2026-01-05", agora)).toBe(false);
  });
});

describe("combinePaymentTotals — mesma leitura do DTO, por tipo", () => {
  it("separa saldo em aberto e pago de fato, ignorando cancelados", () => {
    const totals = combinePaymentTotals(
      [
        // 2 pagos: um integral sem valor (300) e um com valor pago 205 sobre 200.
        { type: "PAYABLE", status: "PAID", amount: 500, paidAmount: 205 },
        // parcial: 1092,27 com 500 pagos + um pendente cheio de 100.
        {
          type: "PAYABLE",
          status: "PENDING",
          amount: 1192.27,
          paidAmount: 500,
        },
        // pró-labore cancelado depois de "pago": não conta em nada.
        { type: "PAYABLE", status: "CANCELLED", amount: 4000, paidAmount: 0 },
        { type: "RECEIVABLE", status: "PAID", amount: 1000, paidAmount: 0 },
      ],
      [{ type: "PAYABLE", status: "PAID", amount: 200 }],
    );
    expect(totals.PAYABLE).toEqual({ open: 692.27, paid: 1005 });
    expect(totals.RECEIVABLE).toEqual({ open: 0, paid: 1000 });
  });
});

describe("invoiceFinancialState", () => {
  const now = new Date("2026-11-10T12:00:00.000Z");
  const base = {
    amount: 123.45,
    paidAmount: null,
    dueDate: new Date("2026-11-20T12:00:00.000Z"),
  };

  it("pendente dentro do prazo aguarda pagamento", () => {
    const v = invoiceFinancialState({ ...base, status: "PENDING" }, now);
    expect(v).toMatchObject({
      state: "AWAITING_PAYMENT",
      overdue: false,
      remaining: 123.45,
    });
  });

  it("vencida sem pagamento é OVERDUE; vencendo hoje ainda não", () => {
    const venceu = new Date("2026-11-09T12:00:00.000Z");
    expect(
      invoiceFinancialState(
        { ...base, status: "PENDING", dueDate: venceu },
        now,
      ).state,
    ).toBe("OVERDUE");
    expect(
      invoiceFinancialState({ ...base, status: "PENDING", dueDate: now }, now)
        .state,
    ).toBe("AWAITING_PAYMENT");
  });

  it("parcial carrega só o saldo e mantém o atraso", () => {
    const v = invoiceFinancialState(
      {
        ...base,
        status: "PENDING",
        paidAmount: 47.5,
        dueDate: new Date("2026-11-01T12:00:00.000Z"),
      },
      now,
    );
    expect(v).toMatchObject({
      state: "PARTIAL",
      overdue: true,
      paidAmount: 47.5,
      remaining: 75.95,
    });
  });

  it("paga, cancelada e consolidada nunca têm saldo", () => {
    expect(
      invoiceFinancialState({ ...base, status: "PAID" }, now),
    ).toMatchObject({ state: "PAID", remaining: 0, paidAmount: 123.45 });
    expect(
      invoiceFinancialState({ ...base, status: "CANCELLED" }, now),
    ).toMatchObject({ state: "CANCELLED", remaining: 0 });
    expect(
      invoiceFinancialState(
        { ...base, status: "PENDING", consolidated: true },
        now,
      ).state,
    ).toBe("CONSOLIDATED");
  });
});
