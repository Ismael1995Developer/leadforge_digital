import { describe, expect, it } from "vitest";
import {
  commercialTermsV2Schema,
  parseCommercialTermsV2,
} from "./commercial-terms";

const validTerms = () => ({
  version: 2 as const,
  paymentMethods: {
    pix: { enabled: true, discountBps: 500 },
    creditCard: { enabled: true, maxInstallments: 6 },
    boleto: { enabled: true },
  },
});

describe("CommercialTerms v2", () => {
  it("faz parse do snapshot versionado completo", () => {
    // A leitura normaliza o Pix: desconto ligado vira `discountEnabled: true`.
    const expected = validTerms();
    expect(parseCommercialTermsV2(validTerms())).toEqual({
      ...expected,
      paymentMethods: {
        ...expected.paymentMethods,
        pix: { enabled: true, discountEnabled: true, discountBps: 500 },
      },
    });
  });

  it.each([0, 13])(
    "rejeita limite de parcelas do cartão fora de 1..12: %s",
    (maxInstallments) => {
      const input = validTerms();
      input.paymentMethods.creditCard.maxInstallments = maxInstallments;
      expect(commercialTermsV2Schema.safeParse(input).success).toBe(false);
    },
  );

  it("rejeita desconto Pix acima de 10000 bps", () => {
    const input = validTerms();
    input.paymentMethods.pix.discountBps = 10_001;
    expect(commercialTermsV2Schema.safeParse(input).success).toBe(false);
  });

  it("rejeita quando nenhum método está habilitado", () => {
    const input = validTerms();
    input.paymentMethods.pix.enabled = false;
    input.paymentMethods.creditCard.enabled = false;
    input.paymentMethods.boleto.enabled = false;
    const result = commercialTermsV2Schema.safeParse(input);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["paymentMethods"]);
    }
  });

  it.each([
    ["somente cartão", false, true, false],
    ["somente boleto", false, false, true],
    ["somente Pix sem desconto", true, false, false],
  ])("aceita %s", (_label, pix, creditCard, boleto) => {
    const input = validTerms();
    input.paymentMethods.pix = { enabled: pix, discountBps: 0 };
    input.paymentMethods.creditCard.enabled = creditCard;
    input.paymentMethods.boleto.enabled = boleto;
    expect(commercialTermsV2Schema.safeParse(input).success).toBe(true);
  });
});
