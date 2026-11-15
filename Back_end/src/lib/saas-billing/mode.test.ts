import { describe, expect, it } from "vitest";
import {
  effectiveSaasBillingMode,
  isMercadoPagoMode,
  resolveSaasBillingMode,
} from "./mode";

const CREDS = {
  SAAS_MERCADOPAGO_ACCESS_TOKEN: "token-ficticio",
  SAAS_MERCADOPAGO_WEBHOOK_SECRET: "segredo-ficticio",
};

describe("modo de cobrança SaaS: off por padrão", () => {
  it("sem variável ou com texto desconhecido, fica off", () => {
    expect(resolveSaasBillingMode({})).toBe("off");
    expect(resolveSaasBillingMode({ SAAS_BILLING_MODE: "on" })).toBe("off");
    expect(resolveSaasBillingMode({ SAAS_BILLING_MODE: "LIVE2" })).toBe("off");
  });

  it("simulated liga fora de produção, com ou sem parâmetro explícito", () => {
    const env = { NODE_ENV: "test", SAAS_BILLING_MODE: " Simulated " };
    expect(resolveSaasBillingMode(env)).toBe("simulated");
    expect(effectiveSaasBillingMode("simulated", { NODE_ENV: "test" })).toBe(
      "simulated",
    );
    // parâmetro explícito off vence a variável
    expect(effectiveSaasBillingMode("off", env)).toBe("off");
  });

  it("em produção simulated e sandbox ficam off", () => {
    for (const mode of ["simulated", "sandbox"]) {
      const env = { NODE_ENV: "production", SAAS_BILLING_MODE: mode, ...CREDS };
      expect(resolveSaasBillingMode(env)).toBe("off");
    }
    expect(
      effectiveSaasBillingMode("simulated", { NODE_ENV: "production" }),
    ).toBe("off");
  });
});

describe("modo live (033.A1)", () => {
  it("liga só com SAAS_BILLING_MODE=live e as duas credenciais", () => {
    const env = { NODE_ENV: "production", SAAS_BILLING_MODE: "live", ...CREDS };
    expect(resolveSaasBillingMode(env)).toBe("live");
    expect(
      resolveSaasBillingMode({ ...env, SAAS_BILLING_MODE: " Live " }),
    ).toBe("live");
  });

  it("sem token ou sem segredo do webhook fica off (nunca outro modo)", () => {
    const base = { NODE_ENV: "production", SAAS_BILLING_MODE: "live" };
    expect(resolveSaasBillingMode(base)).toBe("off");
    expect(
      resolveSaasBillingMode({
        ...base,
        SAAS_MERCADOPAGO_ACCESS_TOKEN: "token-ficticio",
      }),
    ).toBe("off");
    expect(
      resolveSaasBillingMode({
        ...base,
        SAAS_MERCADOPAGO_ACCESS_TOKEN: "  ",
        SAAS_MERCADOPAGO_WEBHOOK_SECRET: "segredo-ficticio",
      }),
    ).toBe("off");
    // fora de produção também não cai em simulated/sandbox
    expect(
      resolveSaasBillingMode({ NODE_ENV: "test", SAAS_BILLING_MODE: "live" }),
    ).toBe("off");
  });

  it("não liga sem pedir: credenciais sozinhas não ativam nada", () => {
    expect(resolveSaasBillingMode({ NODE_ENV: "production", ...CREDS })).toBe(
      "off",
    );
    expect(
      resolveSaasBillingMode({
        NODE_ENV: "production",
        SAAS_BILLING_MODE: "off",
        ...CREDS,
      }),
    ).toBe("off");
  });

  it("parâmetro explícito off vence a variável live", () => {
    const env = { NODE_ENV: "production", SAAS_BILLING_MODE: "live", ...CREDS };
    expect(effectiveSaasBillingMode("off", env)).toBe("off");
  });

  it("isMercadoPagoMode cobre sandbox e live, não simulated", () => {
    expect(isMercadoPagoMode("live")).toBe(true);
    expect(isMercadoPagoMode("sandbox")).toBe(true);
    expect(isMercadoPagoMode("simulated")).toBe(false);
    expect(isMercadoPagoMode("off")).toBe(false);
  });
});
