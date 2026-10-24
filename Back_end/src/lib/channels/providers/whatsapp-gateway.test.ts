/**
 * Adaptador do gateway (Baileys/QR) — o contrato REST com o gateway e o
 * retorno ficam exatamente como antes do núcleo neutro: mesmo caminho, mesmo
 * corpo (incluindo `sender`) e a `WaMessage` do gateway devolvida intacta,
 * que é o que a rota do painel repassa ao browser.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WaMessage } from "@backend/lib/whatsapp/types";

const gwJson = vi.fn();
vi.mock("@backend/lib/whatsapp/gateway", () => ({
  gwJson: (...a: unknown[]) => gwJson(...a),
}));

const { WhatsAppGatewayProvider } = await import("./whatsapp-gateway");

const fromGateway: WaMessage = {
  id: "3EB0ABC",
  chatId: "5511999999999@s.whatsapp.net",
  fromMe: true,
  timestamp: 1_760_000_000,
  text: "olá",
  type: "text",
  ackStatus: 1,
  quotedId: "3EB0QUOTED",
  senderUserId: "user-1",
  senderName: "Ana",
  senderType: "agent",
};

beforeEach(() => {
  gwJson.mockReset();
  gwJson.mockResolvedValue({ message: fromGateway });
});

describe("WhatsAppGatewayProvider.sendText", () => {
  it("chama o gateway com o mesmo caminho e corpo de antes", async () => {
    const provider = new WhatsAppGatewayProvider("marketing");
    await provider.sendText({
      recipientId: "5511999999999@s.whatsapp.net",
      text: "olá",
      quotedMessageId: "3EB0QUOTED",
      sender: { userId: "user-1", userName: "Ana", type: "agent" },
    });

    expect(gwJson).toHaveBeenCalledTimes(1);
    const [path, init] = gwJson.mock.calls[0] as [string, RequestInit];
    expect(path).toBe("/sessions/marketing/send");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      jid: "5511999999999@s.whatsapp.net",
      text: "olá",
      quotedId: "3EB0QUOTED",
      sender: { userId: "user-1", userName: "Ana", type: "agent" },
    });
  });

  it("devolve a WaMessage do gateway intacta (todos os campos, não só o contrato neutro)", async () => {
    const provider = new WhatsAppGatewayProvider("solar");
    const sent = await provider.sendText({
      recipientId: fromGateway.chatId,
      text: "olá",
    });
    expect(sent).toBe(fromGateway);
    expect(sent.type).toBe("text");
    expect(sent.ackStatus).toBe(1);
  });

  it("sem sender e sem citação: os campos seguem ausentes do corpo, como antes", async () => {
    const provider = new WhatsAppGatewayProvider("myfamily");
    await provider.sendText({ recipientId: "x@s.whatsapp.net", text: "oi" });
    const [, init] = gwJson.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      jid: "x@s.whatsapp.net",
      text: "oi",
    });
  });
});
