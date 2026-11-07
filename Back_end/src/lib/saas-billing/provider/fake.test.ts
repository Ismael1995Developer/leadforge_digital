import { afterEach, describe, expect, it, vi } from "vitest";
import {
  FAKE_SIGNATURE_HEADER,
  FakeSaasBillingProvider,
  signFakeWebhook,
} from "./fake";
import {
  getSaasBillingProvider,
  resetSaasBillingProviderForTests,
} from "./registry";

const SECRET = "segredo-de-teste-local";
const NOW = new Date("2032-01-10T15:00:00.000Z");
const nowSec = Math.floor(NOW.getTime() / 1000);
const body = JSON.stringify({
  eventId: "evt_1",
  externalId: "fake_abc",
  type: "payment.updated",
});

function verify(
  rawBody: string,
  header: string | undefined,
  options: { secret?: string | undefined; now?: Date } = {},
) {
  const provider = new FakeSaasBillingProvider({
    webhookSecret: "secret" in options ? options.secret : SECRET,
  });
  return provider.verifyWebhook({
    rawBody,
    headers: { [FAKE_SIGNATURE_HEADER]: header },
    now: options.now ?? NOW,
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetSaasBillingProviderForTests();
});

describe("provedor falso: local, determinístico e idempotente", () => {
  const input = {
    chargeId: "chg_1",
    amountCents: 3000,
    currency: "BRL" as const,
    description: "x",
    idempotencyKey: "key-1",
    expiresAt: new Date("2032-01-13T00:00:00Z"),
  };

  it("não faz nenhuma chamada de rede", async () => {
    const fetchSpy = vi.fn(() => {
      throw new Error("rede proibida");
    });
    vi.stubGlobal("fetch", fetchSpy);
    const provider = new FakeSaasBillingProvider();
    const created = await provider.createCharge(input);
    await provider.getCharge(created.externalId);
    await provider.cancelCharge(created.externalId, "k");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("a mesma chave devolve a mesma cobrança, com o mesmo identificador", async () => {
    const provider = new FakeSaasBillingProvider();
    const first = await provider.createCharge(input);
    const again = await provider.createCharge(input);
    expect(again).toEqual(first);
    expect(first.externalId).toBe(provider.externalIdFor("key-1"));
    expect(first).toMatchObject({ status: "pending", amountCents: 3000 });
  });

  it("a mesma chave com outro valor é conflito", async () => {
    const provider = new FakeSaasBillingProvider();
    await provider.createCharge(input);
    await expect(
      provider.createCharge({ ...input, amountCents: 1 }),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
  });

  it("o estado é configurável e a indisponibilidade é simulável", async () => {
    const provider = new FakeSaasBillingProvider();
    const created = await provider.createCharge(input);
    provider.setStatus(created.externalId, "approved");
    expect((await provider.getCharge(created.externalId)).status).toBe(
      "approved",
    );

    provider.failNext("get");
    await expect(provider.getCharge(created.externalId)).rejects.toMatchObject({
      code: "PROVIDER_ERROR",
    });
    expect((await provider.getCharge(created.externalId)).status).toBe(
      "approved",
    );
  });
});

describe("assinatura do webhook, verificada antes de interpretar o corpo", () => {
  it("aceita assinatura válida e devolve só campos mínimos", () => {
    const result = verify(body, signFakeWebhook(SECRET, body, nowSec));
    expect(result).toMatchObject({
      ok: true,
      event: {
        eventId: "evt_1",
        externalId: "fake_abc",
        eventType: "payment.updated",
      },
    });
    if (result.ok) {
      expect(result.event.eventTimestamp.toISOString()).toBe(NOW.toISOString());
      expect(result.event.payloadDigest).toMatch(/^[0-9a-f]{64}$/);
      // o corpo cru não volta: só os campos mínimos
      expect(Object.keys(result.event).sort()).toEqual([
        "eventId",
        "eventTimestamp",
        "eventType",
        "externalId",
        "payloadDigest",
      ]);
    }
  });

  it("sem segredo configurado, tudo é recusado (fail-closed)", () => {
    expect(
      verify(body, signFakeWebhook(SECRET, body, nowSec), {
        secret: undefined,
      }),
    ).toEqual({ ok: false, reason: "not_configured" });
    expect(
      verify(body, signFakeWebhook(SECRET, body, nowSec), { secret: "" }),
    ).toEqual({ ok: false, reason: "not_configured" });
  });

  it.each([
    ["ausente", undefined, "missing_signature"],
    ["mal formada", "v1=zzz", "malformed_signature"],
    ["hex curto", `t=${nowSec},v1=abcd`, "malformed_signature"],
  ])("recusa assinatura %s", (_label, header, reason) => {
    expect(verify(body, header)).toEqual({ ok: false, reason });
  });

  it("recusa segredo errado e corpo adulterado", () => {
    expect(
      verify(body, signFakeWebhook("outro-segredo", body, nowSec)),
    ).toEqual({
      ok: false,
      reason: "invalid_signature",
    });
    const tampered = body.replace("evt_1", "evt_2");
    expect(verify(tampered, signFakeWebhook(SECRET, body, nowSec))).toEqual({
      ok: false,
      reason: "invalid_signature",
    });
    // o instante também é assinado: trocá-lo invalida
    const header = signFakeWebhook(SECRET, body, nowSec).replace(
      `t=${nowSec}`,
      `t=${nowSec + 1}`,
    );
    expect(verify(body, header)).toEqual({
      ok: false,
      reason: "invalid_signature",
    });
  });

  it("a assinatura é conferida antes de o corpo ser lido", () => {
    // corpo que nem é JSON, com assinatura errada: a razão é a assinatura
    expect(
      verify("não é json", signFakeWebhook("x", "não é json", nowSec)),
    ).toEqual({
      ok: false,
      reason: "invalid_signature",
    });
    // com assinatura certa, aí sim o corpo é rejeitado
    expect(
      verify("não é json", signFakeWebhook(SECRET, "não é json", nowSec)),
    ).toEqual({
      ok: false,
      reason: "malformed_body",
    });
  });

  it("recusa evento velho e evento do futuro (janela de 5 minutos)", () => {
    const old = nowSec - 301;
    expect(verify(body, signFakeWebhook(SECRET, body, old))).toEqual({
      ok: false,
      reason: "stale",
    });
    const future = nowSec + 301;
    expect(verify(body, signFakeWebhook(SECRET, body, future))).toEqual({
      ok: false,
      reason: "stale",
    });
    expect(verify(body, signFakeWebhook(SECRET, body, nowSec - 299)).ok).toBe(
      true,
    );
  });

  it.each([
    ["array", "[]"],
    ["sem eventId", JSON.stringify({ externalId: "x", type: "t" })],
    [
      "eventId gigante",
      JSON.stringify({ eventId: "e".repeat(201), externalId: "x", type: "t" }),
    ],
    [
      "tipos errados",
      JSON.stringify({ eventId: 1, externalId: "x", type: "t" }),
    ],
  ])("recusa corpo %s, mesmo assinado", (_label, raw) => {
    expect(verify(raw, signFakeWebhook(SECRET, raw, nowSec))).toEqual({
      ok: false,
      reason: "malformed_body",
    });
  });
});

describe("registro do provedor por modo", () => {
  it("desligado e live não têm provedor; simulated usa o falso", () => {
    expect(getSaasBillingProvider("off", {})).toBeNull();
    expect(getSaasBillingProvider("live" as never, {})).toBeNull();
    const provider = getSaasBillingProvider("simulated", {
      SAAS_BILLING_WEBHOOK_SECRET: SECRET,
    });
    expect(provider?.key).toBe("fake");
    expect(
      provider?.verifyWebhook({
        rawBody: body,
        headers: {
          [FAKE_SIGNATURE_HEADER]: signFakeWebhook(SECRET, body, nowSec),
        },
        now: NOW,
      }).ok,
    ).toBe(true);
  });

  it("simulated sem segredo recusa todo webhook", () => {
    const provider = getSaasBillingProvider("simulated", {});
    expect(
      provider?.verifyWebhook({
        rawBody: body,
        headers: {
          [FAKE_SIGNATURE_HEADER]: signFakeWebhook(SECRET, body, nowSec),
        },
        now: NOW,
      }),
    ).toEqual({ ok: false, reason: "not_configured" });
  });
});
