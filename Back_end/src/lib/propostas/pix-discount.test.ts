import { describe, expect, it } from "vitest";
import {
  activePixDiscountBps,
  commercialTermsV2Schema,
  isPixDiscountActive,
  parseCommercialTermsV2,
  type CommercialTermsV2,
} from "./commercial-terms";
import { enabledPaymentMethodLabels } from "./commercial-display";
import { allowedMethodsForCharge, pixDiscountBpsFor } from "./payment-methods";
import { resolveInitialCharge } from "./initial-charge";
import type { ProposalItem } from "./types";

const ITEM: ProposalItem = {
  kind: "service",
  refId: "svc",
  name: "Serviço",
  price: 50,
  billingType: "ONE_TIME",
};
const CTX = {
  now: new Date("2026-10-22T15:00:00.000Z"),
  timeZone: "America/Sao_Paulo",
  title: "Proposta",
};

function terms(pix: {
  enabled?: boolean;
  discountBps?: number;
  discountEnabled?: boolean;
}): CommercialTermsV2 {
  return {
    version: 2,
    paymentMethods: {
      pix: { enabled: true, discountBps: 0, ...pix },
      creditCard: { enabled: true, maxInstallments: 12 },
      boleto: { enabled: true },
    },
  };
}

const charge = (t: CommercialTermsV2 | null, method: string | null) => {
  const r = resolveInitialCharge(
    { items: [ITEM], discountPercent: null, commercialTermsSnapshot: t },
    method,
    CTX,
  );
  return r.kind === "INITIAL_CHARGE" ? r.amountCents : 0;
};

describe("desconto Pix: só com a configuração explícita ativa", () => {
  const OFF_WITH_RESIDUE = terms({ discountEnabled: false, discountBps: 500 });
  const ON = terms({ discountEnabled: true, discountBps: 500 });

  it("1–4. flag false + bps residual: nenhum desconto em Pix, cartão, boleto ou sem método", () => {
    for (const m of ["pix", "credit_card", "debit_card", "boleto", null]) {
      expect(pixDiscountBpsFor(OFF_WITH_RESIDUE, m)).toBe(0);
      expect(charge(OFF_WITH_RESIDUE, m)).toBe(5_000);
    }
    expect(isPixDiscountActive(OFF_WITH_RESIDUE)).toBe(false);
    expect(activePixDiscountBps(OFF_WITH_RESIDUE)).toBe(0);
  });

  it("5. flag true + 500 bps + Pix: 5% de desconto (R$ 47,50)", () => {
    expect(charge(ON, "pix")).toBe(4_750);
    expect(isPixDiscountActive(ON)).toBe(true);
  });

  it("6–7. flag true + cartão ou boleto: sem desconto", () => {
    expect(charge(ON, "credit_card")).toBe(5_000);
    expect(charge(ON, "debit_card")).toBe(5_000);
    expect(charge(ON, "boleto")).toBe(5_000);
  });

  it("8. flag true + discountBps 0: sem desconto", () => {
    const zero = terms({ discountEnabled: true, discountBps: 0 });
    expect(isPixDiscountActive(zero)).toBe(false);
    expect(charge(zero, "pix")).toBe(5_000);
  });

  it("9. snapshot v2 legado SEM a flag: bps > 0 segue ligado (semântica do formulário: só grava bps com a caixa marcada); bps 0 = desligado", () => {
    const legacyOn = terms({ discountBps: 500 });
    expect(legacyOn.paymentMethods.pix).not.toHaveProperty("discountEnabled");
    expect(charge(legacyOn, "pix")).toBe(4_750);
    expect(charge(terms({ discountBps: 0 }), "pix")).toBe(5_000);
  });

  it("proposta v1 (sem snapshot): não existe configuração explícita → nenhum desconto", () => {
    expect(isPixDiscountActive(null)).toBe(false);
    expect(charge(null, "pix")).toBe(5_000);
    expect(pixDiscountBpsFor(null, "pix")).toBe(0);
  });

  it("Pix desabilitado como método: nenhum desconto mesmo com a flag e os bps", () => {
    const off = terms({
      enabled: false,
      discountEnabled: true,
      discountBps: 500,
    });
    expect(isPixDiscountActive(off)).toBe(false);
    expect(charge(off, "pix")).toBe(5_000);
  });

  it("checkout: flag false NÃO restringe o pagamento a Pix; flag true restringe", () => {
    expect(allowedMethodsForCharge(OFF_WITH_RESIDUE, "pix")).toEqual([
      "pix",
      "credit_card",
      "debit_card",
      "boleto",
    ]);
    expect(allowedMethodsForCharge(ON, "pix")).toEqual(["pix"]);
  });

  it("rótulo da proposta (PDF/contrato): só cita desconto quando ativo", () => {
    expect(enabledPaymentMethodLabels(OFF_WITH_RESIDUE)[0]).toBe("Pix");
    expect(enabledPaymentMethodLabels(ON)[0]).toBe("Pix (5% de desconto)");
  });

  it("normalização na leitura: desligado vira discountEnabled=false e bps 0; ligado é preservado", () => {
    expect(parseCommercialTermsV2(OFF_WITH_RESIDUE).paymentMethods.pix).toEqual(
      { enabled: true, discountEnabled: false, discountBps: 0 },
    );
    expect(parseCommercialTermsV2(ON).paymentMethods.pix).toEqual({
      enabled: true,
      discountEnabled: true,
      discountBps: 500,
    });
    expect(
      parseCommercialTermsV2(terms({ discountBps: 500 })).paymentMethods.pix,
    ).toEqual({ enabled: true, discountEnabled: true, discountBps: 500 });
    expect(
      parseCommercialTermsV2(terms({ discountBps: 0 })).paymentMethods.pix,
    ).toEqual({ enabled: true, discountEnabled: false, discountBps: 0 });
  });

  it("a regra final NÃO depende da normalização: objeto cru com flag false e bps residual continua sem desconto", () => {
    const raw = commercialTermsV2Schema.safeParse(OFF_WITH_RESIDUE);
    expect(raw.success).toBe(true);
    expect(activePixDiscountBps(OFF_WITH_RESIDUE)).toBe(0);
  });

  it("14. snapshot congelado: resolver não altera o objeto recebido", () => {
    const frozen = structuredClone(ON);
    charge(ON, "pix");
    expect(ON).toEqual(frozen);
  });
});
