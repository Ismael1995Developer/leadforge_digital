import { describe, expect, it } from "vitest";
import {
  normalizeAccountMessage,
  telegramAccountBatchSchema,
} from "./account-inbound";

const raw = {
  id: "7",
  peerId: "99",
  out: false,
  sentAt: 1_700_000_000,
  text: "olá",
  peerName: "Ana",
  peerUsername: "ana_teste",
};

describe("normalizeAccountMessage", () => {
  it("identifica a conversa pelo peer e guarda o texto puro", () => {
    const normalized = normalizeAccountMessage(raw);
    expect(normalized?.direction).toBe("INBOUND");
    expect(normalized?.message).toMatchObject({
      externalId: "7",
      conversationExternalId: "99",
      contactExternalId: "99",
      text: "olá",
      type: "text",
      contactDisplay: { name: "Ana", handle: "ana_teste" },
    });
  });

  it("ignora texto vazio e marca saída da própria conta", () => {
    expect(normalizeAccountMessage({ ...raw, text: " \u0000 " })).toBeNull();
    expect(normalizeAccountMessage({ ...raw, out: true })?.direction).toBe(
      "OUTBOUND",
    );
  });

  it("recusa peer que não é id numérico", () => {
    const parsed = telegramAccountBatchSchema.safeParse({
      tenantId: "leadforge",
      accountId: "marketing",
      messages: [{ ...raw, peerId: "grupo-1" }],
    });
    expect(parsed.success).toBe(false);
  });
});
