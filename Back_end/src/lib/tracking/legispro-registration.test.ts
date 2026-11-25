import { createHash } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildLegisproRegistrationBody,
  legisproRegistrationEventId,
  sendLegisproCompleteRegistration,
} from "./legispro-registration";

const input = {
  requestUrl: "https://leadforgedigital.com.br/api/auth/cadastro",
  marketingConsent: true,
  userId: "user-1",
  plan: { plano: "plus", ciclo: "monthly" },
  fbp: "fb.1.1710000000000.AbCdEf123",
  fbc: null,
  clientIp: "203.0.113.5",
  userAgent: "Test",
};

describe("CompleteRegistration do LegisPro", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("usa o event id combinado e não manda e-mail nem telefone", () => {
    const eventId = legisproRegistrationEventId("user-1");
    expect(eventId).toBe(
      createHash("sha256")
        .update("legispro:complete-registration:user-1")
        .digest("hex"),
    );
    const body = buildLegisproRegistrationBody({ ...input, eventTime: 10 });
    const event = body.data[0] as {
      event_id: string;
      user_data: Record<string, unknown>;
    };
    expect(event.event_id).toBe(eventId);
    expect(event.user_data).not.toHaveProperty("em");
    expect(event.user_data).not.toHaveProperty("ph");
    expect(JSON.stringify(body)).not.toMatch(/email|telefone|phone/i);
    expect(JSON.stringify(body)).not.toContain("1558366032601563");
  });

  it("sem token não chama a Meta e não falha", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("LEGISPRO_META_CAPI_TOKEN", "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(sendLegisproCompleteRegistration(input)).resolves.toBe(
      "skipped",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("com token envia só para o dataset do LegisPro", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("LEGISPRO_META_CAPI_TOKEN", "token-de-teste");
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);
    await expect(sendLegisproCompleteRegistration(input)).resolves.toBe("sent");
    const url = String(fetchMock.mock.calls[0]?.[0]);
    expect(url).toContain("/1484249093573500/events");
    expect(url).not.toContain("1558366032601563");
    const raw = JSON.parse(
      String(
        (fetchMock.mock.calls[0]?.[1] as { body?: string } | undefined)?.body,
      ),
    ) as { data: Array<{ user_data: Record<string, unknown> }> };
    expect(raw.data[0]?.user_data).not.toHaveProperty("em");
    expect(raw.data[0]?.user_data).not.toHaveProperty("ph");
  });

  it("sem consentimento não envia", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("LEGISPRO_META_CAPI_TOKEN", "token-de-teste");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await sendLegisproCompleteRegistration({
      ...input,
      marketingConsent: false,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
