import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * Borda do webhook do Mercado Pago do SaaS (Feature-033.A1/A4): gating por modo,
 * limites e códigos de resposta. A verificação de assinatura, a releitura e a
 * idempotência têm testes próprios (`saas-billing/webhook`, provedor e fluxo).
 */

const receiveWebhook = vi.fn();
const processReceivedEvents = vi.fn();
vi.mock("@backend/lib/saas-billing/webhook", () => ({
  receiveWebhook: (...args: unknown[]) => receiveWebhook(...args),
  processReceivedEvents: (...args: unknown[]) => processReceivedEvents(...args),
}));
vi.mock("@backend/lib/prisma", () => ({ prisma: {} }));
const consume = vi.fn();
vi.mock("@backend/lib/rate-limit-store", () => ({
  consumeSharedRateLimit: (...args: unknown[]) => consume(...args),
}));

import { resetSaasBillingProviderForTests } from "@backend/lib/saas-billing/provider/registry";
import { POST } from "./route";

const ENV_KEYS = [
  "NODE_ENV",
  "SAAS_BILLING_MODE",
  "SAAS_MERCADOPAGO_ACCESS_TOKEN",
  "SAAS_MERCADOPAGO_WEBHOOK_SECRET",
] as const;
const saved: Record<string, string | undefined> = {};

function setEnv(env: Record<string, string | undefined>) {
  for (const key of ENV_KEYS) {
    if (!(key in saved)) saved[key] = process.env[key];
    const value = env[key];
    if (value === undefined) delete process.env[key];
    else (process.env as Record<string, string | undefined>)[key] = value;
  }
}

const live = {
  NODE_ENV: "production",
  SAAS_BILLING_MODE: "live",
  SAAS_MERCADOPAGO_ACCESS_TOKEN: "token-ficticio",
  SAAS_MERCADOPAGO_WEBHOOK_SECRET: "segredo-ficticio",
};

function call(body = '{"type":"payment","data":{"id":"1"}}') {
  return POST(
    new NextRequest("http://localhost/api/saas/webhooks/mercadopago", {
      method: "POST",
      headers: {
        "x-signature": "ts=1,v1=aa",
        "content-type": "application/json",
      },
      body,
    }),
  );
}

beforeEach(() => {
  receiveWebhook.mockReset();
  processReceivedEvents.mockReset().mockResolvedValue({ processed: 1 });
  consume.mockReset().mockResolvedValue({ ok: true });
  resetSaasBillingProviderForTests();
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else (process.env as Record<string, string | undefined>)[key] = saved[key];
  }
  resetSaasBillingProviderForTests();
});

describe("POST /api/saas/webhooks/mercadopago", () => {
  it("modo desligado: 404 e nada é lido", async () => {
    setEnv({ NODE_ENV: "production" });
    const res = await call();
    expect(res.status).toBe(404);
    expect(receiveWebhook).not.toHaveBeenCalled();
  });

  it("produção com sandbox ou simulated: 404", async () => {
    for (const mode of ["sandbox", "simulated"]) {
      setEnv({ ...live, SAAS_BILLING_MODE: mode });
      expect((await call()).status).toBe(404);
    }
    expect(receiveWebhook).not.toHaveBeenCalled();
  });

  it("live sem o segredo do webhook: 404 (fail-closed)", async () => {
    setEnv({ ...live, SAAS_MERCADOPAGO_WEBHOOK_SECRET: undefined });
    expect((await call()).status).toBe(404);
    expect(receiveWebhook).not.toHaveBeenCalled();
  });

  it("live com credenciais: evento novo é processado e responde 200", async () => {
    setEnv(live);
    receiveWebhook.mockResolvedValue({
      accepted: true,
      duplicate: false,
      eventRowId: "row1",
    });
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(processReceivedEvents).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        onlyEventIds: ["row1"],
        provider: expect.objectContaining({ key: "mercadopago" }),
      }),
    );
  });

  it("evento duplicado: 200 sem reprocessar", async () => {
    setEnv(live);
    receiveWebhook.mockResolvedValue({
      accepted: true,
      duplicate: true,
      eventRowId: null,
    });
    expect((await call()).status).toBe(200);
    expect(processReceivedEvents).not.toHaveBeenCalled();
  });

  it("assinatura inválida: 401 sem dizer o motivo; corpo malformado: 400", async () => {
    setEnv(live);
    receiveWebhook.mockResolvedValueOnce({
      accepted: false,
      reason: "invalid_signature",
    });
    const denied = await call();
    expect(denied.status).toBe(401);
    expect(await denied.text()).toBe("");
    receiveWebhook.mockResolvedValueOnce({
      accepted: false,
      reason: "malformed_body",
    });
    expect((await call()).status).toBe(400);
    expect(processReceivedEvents).not.toHaveBeenCalled();
  });

  it("falha ao processar não derruba: o evento fica gravado e responde 200", async () => {
    setEnv(live);
    receiveWebhook.mockResolvedValue({
      accepted: true,
      duplicate: false,
      eventRowId: "row2",
    });
    processReceivedEvents.mockRejectedValue(new Error("banco fora"));
    expect((await call()).status).toBe(200);
  });

  it("corpo grande demais: 413; limite por IP: 429", async () => {
    setEnv(live);
    expect((await call("x".repeat(20 * 1024))).status).toBe(413);
    consume.mockResolvedValueOnce({ ok: false });
    expect((await call()).status).toBe(429);
    expect(receiveWebhook).not.toHaveBeenCalled();
  });
});
