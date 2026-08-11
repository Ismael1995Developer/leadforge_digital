import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { sendMetaCapiLeadEvent } from "./metaCapi";

function fakeRequest(): NextRequest {
  return new NextRequest("https://leadforgedigital.com.br/diagnostico", {
    headers: {
      "user-agent": "vitest-agent",
      cookie: "_fbp=fb.1.111.222; _fbc=fb.1.111.333",
    },
  });
}

describe("sendMetaCapiLeadEvent", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
    vi.stubEnv("META_CAPI_ACCESS_TOKEN", "test-token");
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
    expect(event.user_data.fn).toEqual(["jose"]);
    expect(event.user_data.ln).toEqual(["silva"]);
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
  });
});
