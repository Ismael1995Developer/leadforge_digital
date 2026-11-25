import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildLegisproSubscribeBody,
  legisproSubscribeEventId,
  sendLegisproSubscribe,
} from "./legispro-subscribe";

const input = {
  requestUrl:
    "https://leadforgedigital.com.br/api/saas/assinaturas/meta-inscricao",
  marketingConsent: true,
  chargeId: "ch_pago",
  amountCents: 18900,
  packageCode: "plus",
  billingCycle: "monthly",
  fbp: "fb.1.1710000000000.AbCdEf123",
  fbc: null,
  clientIp: "203.0.113.5",
  userAgent: "Test",
};

describe("Subscribe do LegisPro", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("manda o valor pago em reais e o mesmo id do navegador", () => {
    const body = buildLegisproSubscribeBody({ ...input, eventTime: 10 });
    const event = body?.data[0] as {
      event_name: string;
      event_id: string;
      custom_data: { value: number; currency: string };
      user_data: Record<string, unknown>;
    };
    expect(event.event_name).toBe("Subscribe");
    expect(event.event_id).toBe(legisproSubscribeEventId("ch_pago"));
    expect(event.event_id).toBe("subscribe:ch_pago");
    expect(event.custom_data).toMatchObject({ value: 189, currency: "BRL" });
    expect(event.user_data).not.toHaveProperty("em");
    expect(event.user_data).not.toHaveProperty("ph");
    expect(JSON.stringify(body)).not.toContain("1558366032601563");
  });

  it("não monta evento com valor zero", () => {
    expect(
      buildLegisproSubscribeBody({ ...input, amountCents: 0, eventTime: 10 }),
    ).toBeNull();
  });

  it("sem token não chama a Meta", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("LEGISPRO_META_CAPI_TOKEN", "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(sendLegisproSubscribe(input)).resolves.toBe("skipped");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("com token envia só para o dataset do LegisPro", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("LEGISPRO_META_CAPI_TOKEN", "token-de-teste");
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);
    await expect(sendLegisproSubscribe(input)).resolves.toBe("sent");
    const url = String(fetchMock.mock.calls[0]?.[0]);
    expect(url).toContain("/1484249093573500/events");
    expect(url).not.toContain("1558366032601563");
  });

  it("sem consentimento não envia", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("LEGISPRO_META_CAPI_TOKEN", "token-de-teste");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await sendLegisproSubscribe({ ...input, marketingConsent: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
