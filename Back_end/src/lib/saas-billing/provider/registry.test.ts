import { afterEach, describe, expect, it } from "vitest";
import {
  getSaasBillingProvider,
  localMercadoPagoBase,
  resetSaasBillingProviderForTests,
} from "./registry";

afterEach(() => resetSaasBillingProviderForTests());

describe("localMercadoPagoBase", () => {
  it("só aceita simulador http em localhost e nunca em produção", () => {
    const dev = { NODE_ENV: "development" };
    expect(
      localMercadoPagoBase({
        ...dev,
        SAAS_MERCADOPAGO_API_BASE_URL: "http://127.0.0.1:4599",
      }),
    ).toBe("http://127.0.0.1:4599");
    expect(
      localMercadoPagoBase({
        ...dev,
        SAAS_MERCADOPAGO_API_BASE_URL: "http://localhost:4599/x",
      }),
    ).toBe("http://localhost:4599");
    for (const bad of [
      "https://127.0.0.1:4599",
      "http://api.mercadopago.com",
      "http://evil.example.com:80",
      "http://127.0.0.1.evil.com",
      "lixo",
      "",
    ]) {
      expect(
        localMercadoPagoBase({ ...dev, SAAS_MERCADOPAGO_API_BASE_URL: bad }),
      ).toBeUndefined();
    }
    expect(
      localMercadoPagoBase({
        NODE_ENV: "production",
        SAAS_MERCADOPAGO_API_BASE_URL: "http://127.0.0.1:4599",
      }),
    ).toBeUndefined();
  });
});

describe("getSaasBillingProvider por modo", () => {
  const env = (extra: Record<string, string> = {}) => ({
    NODE_ENV: "development",
    ...extra,
  });

  it("off e produção não têm provedor, mesmo com token", () => {
    expect(getSaasBillingProvider(undefined, env())).toBeNull();
    expect(
      getSaasBillingProvider("sandbox", {
        NODE_ENV: "production",
        SAAS_MERCADOPAGO_ACCESS_TOKEN: "t",
      }),
    ).toBeNull();
  });

  it("sandbox sem token não tem provedor; com token é o Mercado Pago recorrente", () => {
    expect(getSaasBillingProvider("sandbox", env())).toBeNull();
    const provider = getSaasBillingProvider(
      "sandbox",
      env({ SAAS_MERCADOPAGO_ACCESS_TOKEN: "t" }),
    );
    expect(provider?.key).toBe("mercadopago");
    expect(provider?.recurring).toBe(true);
  });

  it("o token da agência não é usado", () => {
    expect(
      getSaasBillingProvider(
        "sandbox",
        env({ MERCADOPAGO_ACCESS_TOKEN: "token-da-agencia" }),
      ),
    ).toBeNull();
  });

  it("live (033.A1): só com as duas credenciais; é o Mercado Pago recorrente", () => {
    const live = {
      NODE_ENV: "production",
      SAAS_BILLING_MODE: "live",
      SAAS_MERCADOPAGO_ACCESS_TOKEN: "t",
      SAAS_MERCADOPAGO_WEBHOOK_SECRET: "s",
    };
    const provider = getSaasBillingProvider(undefined, live);
    expect(provider?.key).toBe("mercadopago");
    expect(provider?.recurring).toBe(true);
    const { SAAS_MERCADOPAGO_WEBHOOK_SECRET: _omit, ...semSegredo } = live;
    expect(getSaasBillingProvider(undefined, semSegredo)).toBeNull();
  });

  it("trocar sandbox por live não reaproveita o provedor em cache", () => {
    const creds = {
      SAAS_MERCADOPAGO_ACCESS_TOKEN: "t",
      SAAS_MERCADOPAGO_WEBHOOK_SECRET: "s",
    };
    const sandbox = getSaasBillingProvider("sandbox", env(creds));
    const live = getSaasBillingProvider("live", env(creds));
    expect(sandbox).not.toBe(live);
  });

  it("base local da API nunca vale em live", () => {
    // o adaptador recebe baseUrl indefinida: a chamada vai sempre à API oficial
    const provider = getSaasBillingProvider("live", {
      NODE_ENV: "development",
      SAAS_MERCADOPAGO_ACCESS_TOKEN: "t",
      SAAS_MERCADOPAGO_WEBHOOK_SECRET: "s",
      SAAS_MERCADOPAGO_API_BASE_URL: "http://127.0.0.1:4599",
    }) as unknown as { baseUrl: string };
    expect(provider.baseUrl).toBe("https://api.mercadopago.com");
  });

  it("simulated continua sendo o provedor falso", () => {
    expect(getSaasBillingProvider("simulated", env())?.key).toBe("fake");
  });
});
