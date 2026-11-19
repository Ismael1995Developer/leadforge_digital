/**
 * Feature-045.9 — tempo-limite nas chamadas externas. `fetch` é substituído:
 * nada sai da máquina. Prova que cada chamada leva um `signal` e que o tempo
 * esgotado vira erro claro (no envio, sem convite a repetir às cegas).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  GatewayError,
  gwJson,
  gwSendMedia,
} from "@backend/lib/whatsapp/gateway";
import { WhatsAppCloudApiProvider } from "@backend/lib/channels/providers/whatsapp-cloud-api";
import { GooglePlacesConnector } from "@backend/lib/prospect/connectors/google-places";
import {
  AI_LONG_TIMEOUT_MS,
  AI_SHORT_TIMEOUT_MS,
  createAnthropicClient,
} from "./anthropic-client";

const timeoutError = () =>
  Object.assign(new Error("The operation was aborted due to timeout"), {
    name: "TimeoutError",
  });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("gateway do WhatsApp", () => {
  it("toda chamada REST leva um signal; tempo esgotado vira 504 claro", async () => {
    const fetchMock = vi.fn().mockRejectedValue(timeoutError());
    vi.stubGlobal("fetch", fetchMock);
    const err = await gwJson("/sessions/a/status").catch((e: unknown) => e);
    expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
    expect(err).toBeInstanceOf(GatewayError);
    expect(err).toMatchObject({ status: 504 });
    expect((err as Error).message).toMatch(/não respondeu a tempo/);
  });

  it("no envio, o tempo esgotado pede para conferir antes de reenviar", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(timeoutError()));
    const err = await gwJson("/sessions/a/send", {
      method: "POST",
      body: "{}",
    }).catch((e: unknown) => e);
    expect((err as Error).message).toMatch(/Confira a conversa/);
  });

  it("o sinal de quem chama é respeitado", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const mine = new AbortController().signal;
    await gwJson("/sessions/a/status", { signal: mine });
    expect(fetchMock.mock.calls[0][1].signal).toBe(mine);
  });

  it("falha de rede (não tempo) continua 502", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new TypeError("fetch failed")),
    );
    await expect(
      gwSendMedia("a", Buffer.from("x"), { jid: "1@s", mimetype: "image/png" }),
    ).rejects.toMatchObject({ status: 502 });
  });
});

describe("WhatsApp Cloud API", () => {
  it("tempo esgotado no envio: 504, não repetível", async () => {
    vi.stubEnv("WHATSAPP_CLOUD_ACCESS_TOKEN", "token-de-teste");
    vi.stubEnv("WHATSAPP_CLOUD_API_VERSION", "v21.0");
    vi.stubEnv("WHATSAPP_CLOUD_GRAPH_URL", "https://graph.example.test/");
    const fetchMock = vi.fn().mockRejectedValue(timeoutError());
    vi.stubGlobal("fetch", fetchMock);
    const err = await new WhatsAppCloudApiProvider("pnid-1")
      .sendText({
        recipientId: "5511999999999",
        text: "olá",
        sender: { userId: "u", userName: "Ana", type: "agent" },
      })
      .catch((e: unknown) => e);
    expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
    expect(err).toMatchObject({
      status: 504,
      code: "WA_CLOUD_TIMEOUT",
      retryable: false,
    });
  });
});

describe("Google Places", () => {
  it("leva signal e explica o tempo esgotado", async () => {
    const fetchImpl = vi.fn().mockRejectedValue(timeoutError());
    const c = new GooglePlacesConnector({ apiKey: "k", fetchImpl });
    await expect(c.buscar({ keyword: "padaria" })).rejects.toThrow(
      /não respondeu a tempo/,
    );
    expect(fetchImpl.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });
});

describe("cliente da Anthropic", () => {
  it("tempo-limite explícito (ms) e uma repetição só", () => {
    const curto = createAnthropicClient(AI_SHORT_TIMEOUT_MS);
    expect(curto.timeout).toBe(60_000);
    expect(curto.maxRetries).toBe(1);
    expect(createAnthropicClient(AI_LONG_TIMEOUT_MS).timeout).toBe(300_000);
  });
});
