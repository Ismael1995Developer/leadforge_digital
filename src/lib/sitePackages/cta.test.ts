import { describe, expect, it } from "vitest";
import { checkoutInfoLine, dialogSubmitLabel } from "./cta";

const base = {
  trialDays: null,
  price: null,
  pricePeriod: "MONTHLY" as const,
};

describe("dialogSubmitLabel", () => {
  it("trial usa os dias do pacote (padrão 7)", () => {
    expect(
      dialogSubmitLabel({ ...base, ctaType: "TRIAL", trialDays: 14 }),
    ).toBe("Começar teste grátis de 14 dias");
    expect(dialogSubmitLabel({ ...base, ctaType: "TRIAL" })).toBe(
      "Começar teste grátis de 7 dias",
    );
    expect(dialogSubmitLabel({ ...base, ctaType: "TRIAL", trialDays: 1 })).toBe(
      "Começar teste grátis de 1 dia",
    );
  });

  it("demais tipos mantêm o texto", () => {
    expect(dialogSubmitLabel({ ...base, ctaType: "MERCADO_PAGO" })).toBe(
      "Continuar para pagamento",
    );
    expect(dialogSubmitLabel({ ...base, ctaType: "CUSTOM_URL" })).toBe(
      "Continuar",
    );
    expect(dialogSubmitLabel({ ...base, ctaType: "PROPOSAL" })).toBe(
      "Enviar solicitação",
    );
  });
});

describe("checkoutInfoLine", () => {
  it("só na compra direta, com preço e periodicidade quando há", () => {
    expect(checkoutInfoLine({ ...base, ctaType: "TRIAL" })).toBeNull();
    expect(checkoutInfoLine({ ...base, ctaType: "MERCADO_PAGO" })).toBe(
      "Pague com cartão, Pix ou boleto.",
    );
    const line = checkoutInfoLine({
      ...base,
      ctaType: "MERCADO_PAGO",
      price: 197,
      pricePeriod: "YEARLY",
    });
    expect(line).toContain("por ano");
    expect(line).toContain("197,00");
    expect(line).toContain("cartão, Pix ou boleto");
  });
});
