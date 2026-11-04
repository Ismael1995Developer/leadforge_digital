import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { TelegramAccount } from "./account";
import type { TgPrivateText } from "./private-message";
import { TelegramSessionStore } from "./session-store";
import { fakeFactory, until } from "./test-helpers";

const TENANT = "leadforge";
const dirs: string[] = [];
const accounts: TelegramAccount[] = [];

afterEach(() => {
  for (const account of accounts.splice(0)) account.shutdown();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const text: TgPrivateText = {
  id: "7",
  peerId: "99",
  out: false,
  sentAt: 1_700_000_000,
  text: "olá",
};

describe("entrega da mensagem privada", () => {
  it("grava pelo callback e só então avisa o stream", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tg-inbox-"));
    dirs.push(dir);
    const seen: TgPrivateText[][] = [];
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fake = fakeFactory({ history: [text] });
    const account = new TelegramAccount("marketing", {
      store: new TelegramSessionStore(dir, "marketing", randomBytes(32)),
      createClient: fake.factory,
      timing: { settleMs: 500, qrLoginMs: 2000, passwordMs: 2000, logoutMs: 200 },
      onPrivateMessages: async (input) => {
        await gate;
        seen.push(input.messages);
      },
    });
    accounts.push(account);
    const events: string[] = [];
    account.emitter.on("event", (event: { type: string }) => {
      events.push(event.type);
    });
    const pending = account.start(TENANT);
    await until(() => Boolean(fake.last()?.handlers));
    fake.last().emitQr();
    await pending;
    await fake.last().scan();
    await until(() => account.state().status === "connected");
    expect(events).not.toContain("sync");
    release?.();
    await until(() => seen.length === 1);
    expect(seen[0]?.[0]?.text).toBe("olá");
    await until(() => events.includes("sync"));
  });
});
