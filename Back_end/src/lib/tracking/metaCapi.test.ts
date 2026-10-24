import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { sendMetaCapiLeadEvent, sendMetaCapiStoredEvent } from "./metaCapi";
import { sha256Hex } from "./metaCapiHash";

const CONSENT_COOKIE = `lfd_cookie_consent=${encodeURIComponent(
  JSON.stringify({
    necessary: true,
    analytics: true,
    marketing: true,
    functional: true,
    version: 1,
    timestamp: "2026-01-01T00:00:00.000Z",
  }),
)}`;

function fakeRequest(): NextRequest {
  return new NextRequest("https://leadforgedigital.com.br/diagnostico", {
    headers: {
      "user-agent": "vitest-agent",
      cookie: `_fbp=fb.1.111.222; _fbc=fb.1.111.333; ${CONSENT_COOKIE}`,
    },
  });
}

describe("sendMetaCapiLeadEvent", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("META_CAPI_ACCESS_TOKEN", "test-token");
    vi.stubEnv("META_CAPI_API_VERSION", "v23.0");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("não chama fetch quando o token não está configurado", async () => {
    vi.stubEnv("META_CAPI_ACCESS_TOKEN", "");
    await sendMetaCapiLeadEvent(fakeRequest(), {
      eventId: "e1",
      eventSourceUrl: "https://x",
      email: "a@b.com",
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("não chama fetch sem consentimento de cookies de Marketing", async () => {
    const request = new NextRequest(
      "https://leadforgedigital.com.br/diagnostico",
      { headers: { "user-agent": "vitest-agent" } }, // sem o cookie de consentimento
    );
    await sendMetaCapiLeadEvent(request, {
      eventId: "no-consent",
      eventSourceUrl: "https://leadforgedigital.com.br/diagnostico",
      email: "a@b.com",
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("exige o consentimento persistido para sendMetaCapiStoredEvent", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: async () => ({}),
    });
    const input = {
      eventName: "Purchase" as const,
      eventId: "stored-consent-check",
      eventSourceUrl: "https://leadforgedigital.com.br/crm-whatsapp-ia",
    };
    const blocked = await sendMetaCapiStoredEvent(input, false);
    expect(blocked.status).toBe("skipped");
    expect(fetch).not.toHaveBeenCalled();

    const result = await sendMetaCapiStoredEvent(input, true);
    expect(result.status).toBe("sent");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("monta o payload correto e nunca envia PII em texto claro", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: async () => ({}),
    });

    await sendMetaCapiLeadEvent(fakeRequest(), {
      eventId: "abc-123",
      eventSourceUrl: "https://leadforgedigital.com.br/diagnostico",
      email: "lead@exemplo.com",
      phone: "(51) 99999-9999",
      fullName: "José da Silva",
    });

    const call = (fetch as unknown as ReturnType<typeof vi.fn>).mock
      .calls[0] as [string, RequestInit];
    const [url, init] = call;

    expect(url).toContain("/events?access_token=test-token");
    expect(init.body).not.toContain("lead@exemplo.com");
    expect(init.body).not.toContain("99999-9999");

    const body = JSON.parse(init.body as string);
    const event = body.data[0];
    expect(event.event_name).toBe("Lead");
    expect(event.event_id).toBe("abc-123");
    expect(event.action_source).toBe("website");
    expect(event.event_source_url).toBe(
      "https://leadforgedigital.com.br/diagnostico",
    );
    expect(Array.isArray(event.user_data.em)).toBe(true);
    expect(Array.isArray(event.user_data.ph)).toBe(true);
    expect(event.user_data.fn).toEqual([sha256Hex("jose")]);
    expect(event.user_data.ln).toEqual([sha256Hex("silva")]);
    expect(event.user_data.external_id).toEqual([
      sha256Hex("email:lead@exemplo.com"),
    ]);
    expect(init.body).not.toContain("jose");
    expect(init.body).not.toContain("silva");
    expect(event.user_data.fbp).toBe("fb.1.111.222");
    expect(event.user_data.fbc).toBe("fb.1.111.333");
    expect(event.user_data.client_user_agent).toBe("vitest-agent");
  });

  it("inclui custom_data quando informado", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: async () => ({}),
    });
    await sendMetaCapiLeadEvent(fakeRequest(), {
      eventId: "e-custom",
      eventSourceUrl: "https://x",
      email: "a@b.com",
      customData: { content_name: "diagnostico" },
    });
    const call = (fetch as unknown as ReturnType<typeof vi.fn>).mock
      .calls[0] as [string, RequestInit];
    const body = JSON.parse(call[1].body as string);
    expect(body.data[0].custom_data).toEqual({ content_name: "diagnostico" });
  });

  it("resolve sem lançar quando a Meta responde erro, e loga sanitizado", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({
        error: { message: "Invalid parameter", access_token: "leaked?" },
      }),
    });

    await expect(
      sendMetaCapiLeadEvent(fakeRequest(), {
        eventId: "e2",
        eventSourceUrl: "https://x",
        email: "a@b.com",
      }),
    ).resolves.toBeUndefined();

    expect(errSpy).toHaveBeenCalled();
    const loggedArgs = errSpy.mock.calls[0]?.map(String).join(" ") ?? "";
    expect(loggedArgs).not.toContain("leaked?");
    errSpy.mockRestore();
  });

  it("resolve sem lançar quando o fetch rejeita (rede fora)", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error("network down"),
    );
    await expect(
      sendMetaCapiLeadEvent(fakeRequest(), {
        eventId: "e3",
        eventSourceUrl: "https://x",
        email: "a@b.com",
      }),
    ).resolves.toBeUndefined();
  });

  it("omite ph/em quando não há dado suficiente, sem quebrar", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: async () => ({}),
    });
    await sendMetaCapiLeadEvent(fakeRequest(), {
      eventId: "e4",
      eventSourceUrl: "https://x",
    });
    const call = (fetch as unknown as ReturnType<typeof vi.fn>).mock
      .calls[0] as [string, RequestInit];
    const event = JSON.parse(call[1].body as string).data[0];
    expect(event.user_data.em).toBeUndefined();
    expect(event.user_data.ph).toBeUndefined();
    expect(event.user_data.external_id).toBeUndefined();
  });

  it("bloqueia localhost e 127.0.0.1 mesmo com token", async () => {
    for (const url of [
      "http://localhost:3000/api/public/leads",
      "http://127.0.0.1:3000/api/public/leads",
    ]) {
      await sendMetaCapiLeadEvent(new NextRequest(url), {
        eventId: "local",
        eventSourceUrl: url,
      });
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("permite o domínio de produção e preserva event_id", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: async () => ({}),
    });
    await sendMetaCapiLeadEvent(fakeRequest(), {
      eventId: "dedup-123",
      eventSourceUrl: "https://leadforgedigital.com.br/diagnostico",
    });
    const call = (fetch as unknown as ReturnType<typeof vi.fn>).mock
      .calls[0] as [string, RequestInit];
    expect(JSON.parse(call[1].body as string).data[0].event_id).toBe(
      "dedup-123",
    );
  });

  it("substitui event_source_url externo pelo fallback canônico", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: async () => ({}),
    });
    await sendMetaCapiLeadEvent(fakeRequest(), {
      eventId: "source-url",
      eventSourceUrl: "https://site-informado-pelo-lead.example/",
      fallbackPath: "/diagnostico",
    });
    const call = (fetch as unknown as ReturnType<typeof vi.fn>).mock
      .calls[0] as [string, RequestInit];
    expect(JSON.parse(call[1].body as string).data[0].event_source_url).toBe(
      "https://leadforgedigital.com.br/diagnostico",
    );
  });

  it("deriva fbc do fbclid confiável quando o cookie não existe", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: async () => ({}),
    });
    const request = new NextRequest(
      "https://leadforgedigital.com.br/api/public/leads",
      {
        headers: {
          referer: "https://leadforgedigital.com.br/?fbclid=click-123",
          cookie: CONSENT_COOKIE,
        },
      },
    );
    await sendMetaCapiLeadEvent(request, {
      eventId: "fbclid",
      eventSourceUrl: "https://leadforgedigital.com.br/",
    });
    const call = (fetch as unknown as ReturnType<typeof vi.fn>).mock
      .calls[0] as [string, RequestInit];
    const userData = JSON.parse(call[1].body as string).data[0].user_data;
    expect(userData.fbc).toMatch(/^fb\.1\.\d+\.click-123$/);
    expect(userData.fbp).toBeUndefined();
  });

  it("envia Purchase com a atribuição persistida do lead, não a do operador", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: async () => ({}),
    });

    const result = await sendMetaCapiStoredEvent(
      {
        eventName: "Purchase",
        eventId: "crm_purchase_deal-1",
        eventTime: 1_755_097_408,
        eventSourceUrl:
          "https://leadforgedigital.com.br/crm-whatsapp-ia?utm_source=facebook",
        fallbackPath: "/crm-whatsapp-ia",
        email: "cliente@empresa.com",
        phone: "(54) 99999-0000",
        fullName: "Cliente Teste",
        fbc: "fb.1.1755097408.click-123",
        fbp: "fb.1.1755097408.987654321",
        clientIpAddress: "203.0.113.10",
        clientUserAgent: "lead-browser",
        customData: {
          currency: "BRL",
          value: 132,
          content_name: "LeadForge Presence",
        },
      },
      true,
    );

    expect(result.status).toBe("sent");
    const call = (fetch as unknown as ReturnType<typeof vi.fn>).mock
      .calls[0] as [string, RequestInit];
    const event = JSON.parse(call[1].body as string).data[0];
    expect(event.event_name).toBe("Purchase");
    expect(event.event_id).toBe("crm_purchase_deal-1");
    expect(event.event_time).toBe(1_755_097_408);
    expect(event.user_data.fbc).toBe("fb.1.1755097408.click-123");
    expect(event.user_data.fbp).toBe("fb.1.1755097408.987654321");
    expect(event.user_data.client_ip_address).toBe("203.0.113.10");
    expect(event.user_data.client_user_agent).toBe("lead-browser");
    expect(event.custom_data).toMatchObject({
      currency: "BRL",
      value: 132,
      content_name: "LeadForge Presence",
    });
  });
});
