import { describe, expect, it } from "vitest";
import { effectiveSaasBillingMode, resolveSaasBillingMode } from "./mode";

describe("modo de cobrança SaaS: off por padrão, simulated nunca em produção", () => {
  it("sem variável ou com texto desconhecido (inclusive live), fica off", () => {
    expect(resolveSaasBillingMode({})).toBe("off");
    expect(resolveSaasBillingMode({ SAAS_BILLING_MODE: "live" })).toBe("off");
    expect(resolveSaasBillingMode({ SAAS_BILLING_MODE: "on" })).toBe("off");
    expect(effectiveSaasBillingMode("live" as never, {})).toBe("off");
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

  it("em produção é sempre off, mesmo com variável e parâmetro explícito", () => {
    const env = { NODE_ENV: "production", SAAS_BILLING_MODE: "simulated" };
    expect(resolveSaasBillingMode(env)).toBe("off");
    expect(effectiveSaasBillingMode("simulated", env)).toBe("off");
    expect(
      effectiveSaasBillingMode("simulated", { NODE_ENV: "production" }),
    ).toBe("off");
  });
});
