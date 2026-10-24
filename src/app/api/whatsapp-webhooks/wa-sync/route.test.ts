/**
 * Mensagem de ausência no webhook de sync: o envio que falha não pode sumir
 * em silêncio (antes: `.catch(() => undefined)`), nem segurar o cooldown de
 * 12h — a reserva é liberada para a próxima mensagem do cliente tentar de
 * novo. Sem Postgres: sync, fila e provider são mockados; o
 * `releaseAwayReply` no banco tem suíte própria
 * (inbox/automacao-grupos.integration.test.ts).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@backend/lib/whatsapp/sync/repository", () => ({
  ingestSyncBatch: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@backend/lib/whatsapp/inbox/repository", () => ({
  RECENT_INBOUND_WINDOW_MS: 10 * 60 * 1000,
  touchInboxOnChat: vi.fn().mockResolvedValue(undefined),
  touchInboxOnMessage: vi.fn(),
  releaseAwayReply: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@backend/lib/channels/registry", () => ({
  getWhatsAppProvider: vi.fn(),
}));
vi.mock("@backend/lib/tenant/context", () => ({
  resolveTenantIdForChannelAccount: vi.fn().mockResolvedValue("leadforge"),
}));
vi.mock("@backend/lib/observability/logger", () => ({
  logWarn: vi.fn().mockResolvedValue(undefined),
  logError: vi.fn().mockResolvedValue(undefined),
}));

import {
  releaseAwayReply,
  touchInboxOnMessage,
  type WaAwayReplyJob,
} from "@backend/lib/whatsapp/inbox/repository";
import { getWhatsAppProvider } from "@backend/lib/channels/registry";
import { logWarn } from "@backend/lib/observability/logger";
import { POST } from "./route";

const JID = "5511999990000@s.whatsapp.net";
const sendText = vi.fn();

const AWAY: WaAwayReplyJob = {
  account: "marketing",
  jid: JID,
  text: "estamos fora",
  conversationId: "conv-1",
  reservedAt: new Date(),
  previousAwayAt: null,
};

function syncRequest() {
  return new NextRequest("http://localhost/api/whatsapp-webhooks/wa-sync", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-wpp-sync-secret": "segredo-de-teste",
    },
    body: JSON.stringify({
      account: "marketing",
      messages: [
        {
          id: "m1",
          chatId: JID,
          fromMe: false,
          timestamp: Math.floor(Date.now() / 1000),
          text: "oi",
          type: "text",
        },
      ],
    }),
  });
}

beforeEach(() => {
  vi.stubEnv("WPP_SYNC_WEBHOOK_SECRET", "segredo-de-teste");
  vi.clearAllMocks();
  vi.mocked(touchInboxOnMessage).mockResolvedValue(AWAY);
  vi.mocked(getWhatsAppProvider).mockResolvedValue({
    sendText,
  } as unknown as Awaited<ReturnType<typeof getWhatsAppProvider>>);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/whatsapp-webhooks/wa-sync — mensagem de ausência", () => {
  it("envio que falhou libera o cooldown e fica no log técnico — o sync segue ok", async () => {
    sendText.mockRejectedValue(new Error("Sessão não conectada"));

    const res = await POST(syncRequest());

    expect(res.status).toBe(200);
    expect(vi.mocked(releaseAwayReply)).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: "conv-1" }),
    );
    expect(vi.mocked(logWarn)).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: "whatsapp.inbox",
        action: "away-message",
      }),
    );
  });

  it("ausência enviada: a reserva fica (cooldown vale)", async () => {
    sendText.mockResolvedValue({});

    const res = await POST(syncRequest());

    expect(res.status).toBe(200);
    expect(sendText).toHaveBeenCalledWith(
      expect.objectContaining({ recipientId: JID, text: "estamos fora" }),
    );
    expect(vi.mocked(releaseAwayReply)).not.toHaveBeenCalled();
    expect(vi.mocked(logWarn)).not.toHaveBeenCalled();
  });
});
