import { afterEach, describe, expect, it, vi } from "vitest";
import { env } from "../env";
import { logger } from "../logger";
import { postTelegramMessages } from "./sync-client";

const mutable = env as unknown as {
  tgSyncWebhookUrl?: string;
  tgSyncWebhookSecret?: string;
};

const message = {
  id: "7",
  peerId: "99",
  out: false,
  sentAt: 1_700_000_000,
  text: "frase-pendente-xz9",
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("postTelegramMessages", () => {
  it("não chama a rede quando o webhook não está configurado", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const url = mutable.tgSyncWebhookUrl;
    const secret = mutable.tgSyncWebhookSecret;
    mutable.tgSyncWebhookUrl = undefined;
    mutable.tgSyncWebhookSecret = undefined;
    await expect(
      postTelegramMessages({
        tenantId: "leadforge",
        accountId: "marketing",
        messages: [message],
      }),
    ).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    mutable.tgSyncWebhookUrl = url;
    mutable.tgSyncWebhookSecret = secret;
  });

  it("trata HTTP 500 como nova tentativa e não loga o texto", async () => {
    mutable.tgSyncWebhookUrl = "http://127.0.0.1:9/api/webhooks/telegram-account";
    mutable.tgSyncWebhookSecret = "segredo-de-teste";
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    const fetchMock = vi.fn(async () => new Response("não", { status: 500 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      postTelegramMessages({
        tenantId: "leadforge",
        accountId: "marketing",
        messages: [message],
      }),
    ).resolves.toBeNull();
    const call = fetchMock.mock.calls[0] as unknown as [string, RequestInit] | undefined;
    expect(call?.[1]?.headers).toMatchObject({
      "x-tg-sync-secret": "segredo-de-teste",
    });
    expect(JSON.stringify(warn.mock.calls)).not.toContain("frase-pendente-xz9");
  });

  it("confirma só os ids devolvidos e trata timeout como falha", async () => {
    mutable.tgSyncWebhookUrl = "http://127.0.0.1:9/api/webhooks/telegram-account";
    mutable.tgSyncWebhookSecret = "segredo-de-teste";
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ackedIds: ["99:7"] }), { status: 200 }),
      )
      .mockImplementationOnce(
        (_url: string, init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              reject(init.signal?.reason ?? new Error("abort"));
            });
          }),
      );
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      postTelegramMessages({
        tenantId: "leadforge",
        accountId: "marketing",
        messages: [message],
      }),
    ).resolves.toEqual({ ackedIds: ["99:7"] });
    await expect(
      postTelegramMessages(
        {
          tenantId: "leadforge",
          accountId: "marketing",
          messages: [message],
        },
        20,
      ),
    ).resolves.toBeNull();
  });
});
