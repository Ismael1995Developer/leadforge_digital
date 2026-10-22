import { describe, expect, it } from "vitest";
import {
  allowedMethodsForCharge,
  applyDiscountBps,
  isPaymentMethodAllowed,
  paymentTypeToMethod,
  pixDiscountBpsFor,
} from "./payment-methods";
import {
  commercialTermsV2Schema,
  type CommercialTermsV2,
} from "./commercial-terms";
import {
  buildDownPaymentFromForm,
  downPaymentToForm,
} from "./down-payment-input";
import {
  initialChargeStateOf,
  worstInitialChargeState,
} from "./billing-status";

const TERMS: CommercialTermsV2 = {
  version: 2,
  paymentMethods: {
    pix: { enabled: true, discountBps: 500 },
    creditCard: { enabled: true, maxInstallments: 6 },
    boleto: { enabled: false },
  },
};

describe("payment-methods", () => {
  it("método fora do snapshot não é permitido; v1 (sem snapshot) permite todos", () => {
    expect(isPaymentMethodAllowed(TERMS, "pix")).toBe(true);
    expect(isPaymentMethodAllowed(TERMS, "credit_card")).toBe(true);
    expect(isPaymentMethodAllowed(TERMS, "debit_card")).toBe(true);
    expect(isPaymentMethodAllowed(TERMS, "boleto")).toBe(false);
    expect(isPaymentMethodAllowed(TERMS, "bitcoin")).toBe(false);
    expect(isPaymentMethodAllowed(null, "boleto")).toBe(true);
  });

  it("desconto só para Pix", () => {
    expect(pixDiscountBpsFor(TERMS, "pix")).toBe(500);
    expect(pixDiscountBpsFor(TERMS, "credit_card")).toBe(0);
    expect(pixDiscountBpsFor(TERMS, "boleto")).toBe(0);
    expect(pixDiscountBpsFor(TERMS, null)).toBe(0);
    // Proposta v1 (sem snapshot): não há configuração explícita → sem desconto.
    expect(pixDiscountBpsFor(null, "pix")).toBe(0);
    expect(applyDiscountBps(10_000, 500)).toBe(9_500);
    expect(applyDiscountBps(10_001, 0)).toBe(10_001);
  });

  it("fatura emitida com desconto Pix só quita no Pix; sem desconto vale tudo o que o snapshot habilita", () => {
    expect(allowedMethodsForCharge(TERMS, "pix")).toEqual(["pix"]);
    expect(allowedMethodsForCharge(TERMS, "credit_card")).toEqual([
      "pix",
      "credit_card",
      "debit_card",
    ]);
    const noDiscount = structuredClone(TERMS);
    noDiscount.paymentMethods.pix.discountBps = 0;
    expect(allowedMethodsForCharge(noDiscount, "pix")).toEqual([
      "pix",
      "credit_card",
      "debit_card",
    ]);
  });

  it("paymentType do Mercado Pago → método da proposta", () => {
    expect(paymentTypeToMethod("bank_transfer")).toBe("pix");
    expect(paymentTypeToMethod("ticket")).toBe("boleto");
    expect(paymentTypeToMethod("credit_card")).toBe("credit_card");
    expect(paymentTypeToMethod("account_money")).toBeNull();
  });
});

describe("snapshot comercial: entrada é evolução compatível do v2", () => {
  it("v2 antigo (sem downPayment) continua válido", () => {
    expect(commercialTermsV2Schema.safeParse(TERMS).success).toBe(true);
  });

  it("aceita NONE / FIXED / PERCENTAGE válidos", () => {
    for (const downPayment of [
      { mode: "NONE" },
      { mode: "FIXED", fixedCents: 5000, balanceDueDays: 10 },
      { mode: "PERCENTAGE", percentBps: 3000, balanceDueDays: 10 },
    ]) {
      expect(
        commercialTermsV2Schema.safeParse({ ...TERMS, downPayment }).success,
      ).toBe(true);
    }
  });

  it("recusa negativo, zero, percentual > 100% e campos extras (mass assignment)", () => {
    for (const downPayment of [
      { mode: "FIXED", fixedCents: -1 },
      { mode: "FIXED", fixedCents: 0 },
      { mode: "FIXED", fixedCents: 10.5 },
      { mode: "PERCENTAGE", percentBps: 10_001 },
      { mode: "PERCENTAGE", percentBps: 0 },
      { mode: "FIXED", fixedCents: 100, amountCents: 1 },
      { mode: "PERCENTAGE", percentBps: 100, balanceDueDays: 0 },
      { mode: "OTHER" },
    ]) {
      expect(
        commercialTermsV2Schema.safeParse({ ...TERMS, downPayment }).success,
      ).toBe(false);
    }
  });
});

describe("down-payment-input (formulário ↔ snapshot)", () => {
  it("converte reais/percentual do texto para centavos/bps e volta", () => {
    expect(buildDownPaymentFromForm("FIXED", "600,50", "15")).toEqual({
      mode: "FIXED",
      fixedCents: 60_050,
      balanceDueDays: 15,
    });
    expect(buildDownPaymentFromForm("PERCENTAGE", "30", "")).toEqual({
      mode: "PERCENTAGE",
      percentBps: 3000,
    });
    expect(buildDownPaymentFromForm("NONE", "99", "9")).toEqual({
      mode: "NONE",
    });
    expect(
      downPaymentToForm({
        mode: "PERCENTAGE",
        percentBps: 2550,
        balanceDueDays: 7,
      }),
    ).toEqual({ mode: "PERCENTAGE", value: "25.5", balanceDueDays: "7" });
    expect(downPaymentToForm(undefined).mode).toBe("NONE");
  });

  it("texto inválido vira 0 (o servidor recusa depois)", () => {
    expect(buildDownPaymentFromForm("FIXED", "abc", "").mode).toBe("FIXED");
    expect(
      commercialTermsV2Schema.safeParse({
        ...TERMS,
        downPayment: buildDownPaymentFromForm("FIXED", "abc", ""),
      }).success,
    ).toBe(false);
  });
});

describe("billing-status (estado da cobrança inicial no painel)", () => {
  it("deriva do estadoCobranca existente + vencimento", () => {
    expect(initialChargeStateOf("NAO_GERADA", false)).toBe("NOT_APPLICABLE");
    expect(initialChargeStateOf("PENDENTE", false)).toBe("PENDING");
    expect(initialChargeStateOf("EMITIDA", false)).toBe("PENDING");
    expect(initialChargeStateOf("EMITIDA", true)).toBe("OVERDUE");
    expect(initialChargeStateOf("PAGA", true)).toBe("PAID");
    expect(initialChargeStateOf("ERRO", false)).toBe("ERROR");
    expect(initialChargeStateOf("CANCELADA", false)).toBe("CANCELLED");
  });

  it("várias cobranças: vale a pior", () => {
    expect(worstInitialChargeState([])).toBe("NOT_APPLICABLE");
    expect(worstInitialChargeState(["PAID", "PENDING"])).toBe("PENDING");
    expect(worstInitialChargeState(["PENDING", "OVERDUE", "PAID"])).toBe(
      "OVERDUE",
    );
    expect(worstInitialChargeState(["OVERDUE", "ERROR"])).toBe("ERROR");
  });
});
