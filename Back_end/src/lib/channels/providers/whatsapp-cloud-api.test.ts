/**
 * Adaptador da Cloud API — preparado, não ativado. O núcleo neutro não muda o
 * que ele envia nem o que devolve: mesma chamada à Graph API e a mesma
 * `WaMessage` de saída (com autoria). `fetch` é substituído: nada sai da
 * máquina.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GatewayError } from "@backend/lib/whatsapp/gateway";
import { WhatsAppCloudApiProvider } from "./whatsapp-cloud-api";

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("WHATSAPP_CLOUD_ACCESS_TOKEN", "token-de-teste");
  vi.stubEnv("WHATSAPP_CLOUD_API_VERSION", "v21.0");
  vi.stubEnv("WHATSAPP_CLOUD_GRAPH_URL", "https://graph.example.test/");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("WhatsAppCloudApiProvider.sendText", () => {
  it("monta a mesma chamada à Graph API e devolve a WaMessage com autoria", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ messages: [{ id: "wamid.1" }] }), {
        status: 200,
      }),
    );
    const provider = new WhatsAppCloudApiProvider("pnid-1");
    const sent = await provider.sendText({
      recipientId: "+55 (11) 99999-9999",
      text: "olá",
      quotedMessageId: "wamid.0",
      sender: { userId: "user-1", userName: "Ana", type: "agent" },
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://graph.example.test/v21.0/pnid-1/messages");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).authorization).toBe(
      "Bearer token-de-teste",
    );
    expect(JSON.parse(String(init.body))).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "5511999999999",
      type: "text",
      text: { preview_url: true, body: "olá" },
      context: { message_id: "wamid.0" },
    });

    expect(sent).toMatchObject({
      id: "wamid.1",
      chatId: "+55 (11) 99999-9999",
      fromMe: true,
      text: "olá",
      type: "text",
      ackStatus: 2,
      senderUserId: "user-1",
      senderName: "Ana",
      senderType: "agent",
    });
    expect(typeof sent.timestamp).toBe("number");
  });

  it("sem token/versão configurados continua recusando com 503, sem chamar a rede", async () => {
    vi.stubEnv("WHATSAPP_CLOUD_ACCESS_TOKEN", "");
    const provider = new WhatsAppCloudApiProvider("pnid-1");
    const attempt = provider.sendText({ recipientId: "5511", text: "oi" });
    await expect(attempt).rejects.toBeInstanceOf(GatewayError);
    await expect(attempt).rejects.toMatchObject({
      status: 503,
      code: "WA_CLOUD_NOT_CONFIGURED",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
