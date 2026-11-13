import { describe, expect, it } from "vitest";
import { defaultCheckoutBackUrl } from "./payments";

describe("volta do Mercado Pago por produto (029.5)", () => {
  const env = { NEXT_PUBLIC_BASE_URL: "https://leadforge.test/" };

  it("Flow volta ao plano do Flow; Legispro volta à área do titular", () => {
    expect(defaultCheckoutBackUrl(env)).toBe(
      "https://leadforge.test/flow/plano?retorno=mercadopago",
    );
    expect(defaultCheckoutBackUrl(env, "erp_juridico")).toBe(
      "https://leadforge.test/conta/plano?produto=erp_juridico&retorno=mercadopago",
    );
  });

  it("endereço fixo configurado vale para todos; sem base, vazio", () => {
    expect(
      defaultCheckoutBackUrl(
        { SAAS_CHECKOUT_BACK_URL: "https://x.test/volta" },
        "erp_juridico",
      ),
    ).toBe("https://x.test/volta");
    expect(defaultCheckoutBackUrl({})).toBe("");
  });
});
