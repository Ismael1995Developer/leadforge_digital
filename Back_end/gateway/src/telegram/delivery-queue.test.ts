import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { TelegramDelivery, type TelegramDeliveryBatch } from "./delivery-queue";

const message = {
  id: "7",
  peerId: "99",
  out: false,
  sentAt: 1_700_000_000,
  text: "frase-pendente-xz9",
};

function batch(overrides?: Partial<TelegramDeliveryBatch>): TelegramDeliveryBatch {
  return {
    tenantId: "leadforge",
    accountId: "marketing",
    messages: [message],
    ...overrides,
  };
}

describe("TelegramDelivery", () => {
  const dirs: string[] = [];
  const queues: TelegramDelivery[] = [];

  afterEach(() => {
    for (const queue of queues.splice(0)) queue.shutdown();
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  function open(
    post: (input: TelegramDeliveryBatch) => Promise<{ ackedIds: string[] } | null>,
    options?: { maxAttempts?: number; parkMs?: number; maxItems?: number },
  ): TelegramDelivery {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "tg-outbox-"));
    dirs.push(directory);
    const queue = new TelegramDelivery({
      directory,
      sessionId: "marketing",
      key: randomBytes(32),
      post,
      baseMs: 15,
      maxMs: 40,
      parkMs: options?.parkMs ?? 50,
      maxAttempts: options?.maxAttempts ?? 4,
      maxItems: options?.maxItems,
    });
    queues.push(queue);
    return queue;
  }

  it("grava antes da rede, reenvia depois de uma falha e não deixa o texto no arquivo em claro", async () => {
    let calls = 0;
    const queue = open(async () => {
      calls += 1;
      if (calls === 1) return null;
      return { ackedIds: ["99:7"] };
    });
    const pending = queue.submit(batch());
    await viWaitUntil(() => calls >= 1);
    const stored = fs.readFileSync(path.join(dirs[0] ?? "", "outbox.enc"), "utf8");
    expect(stored).not.toContain("frase-pendente-xz9");
    await pending;
    expect(calls).toBe(2);
    expect(fs.existsSync(path.join(dirs[0] ?? "", "outbox.enc"))).toBe(false);
  });

  it("não duplica a mesma mensagem e distingue o mesmo id em outro peer", async () => {
    let release: (value: { ackedIds: string[] }) => void = () => {};
    const gate = new Promise<{ ackedIds: string[] }>((resolve) => {
      release = resolve;
    });
    const seen: TelegramDeliveryBatch[] = [];
    const queue = open(async (input) => {
      seen.push(input);
      return gate;
    });
    const other = { ...message, peerId: "100" };
    const first = queue.submit(batch());
    const second = queue.submit(batch());
    const third = queue.submit(batch({ messages: [message, other] }));
    await viWaitUntil(() => seen.length >= 1);
    expect(seen[0]?.messages.map((item) => `${item.peerId}:${item.id}`)).toEqual([
      "99:7",
    ]);
    release({ ackedIds: ["99:7", "100:7"] });
    await Promise.all([first, second, third]);
    const posted = seen.flatMap((item) =>
      item.messages.map((entry) => `${entry.peerId}:${entry.id}`),
    );
    expect(posted.filter((id) => id === "99:7").length).toBe(1);
    expect(posted).toContain("100:7");
  });

  it("retoma o arquivo depois do reinício", async () => {
    const pendingRelease: {
      current: (value: { ackedIds: string[] } | null) => void;
    } = { current: () => {} };
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "tg-outbox-"));
    dirs.push(directory);
    const key = randomBytes(32);
    const gate = new Promise<{ ackedIds: string[] } | null>((resolve) => {
      pendingRelease.current = resolve;
    });
    const first = new TelegramDelivery({
      directory,
      sessionId: "marketing",
      key,
      post: () => gate,
      baseMs: 15,
      maxMs: 40,
      parkMs: 50,
    });
    queues.push(first);
    const pending = first.submit(batch());
    await viWaitUntil(() => fs.existsSync(path.join(directory, "outbox.enc")));
    first.shutdown();
    pendingRelease.current(null);
    await pending.catch(() => undefined);
    const secondSeen: string[] = [];
    const second = new TelegramDelivery({
      directory,
      sessionId: "marketing",
      key,
      post: async (input) => {
        secondSeen.push(...input.messages.map((item) => item.id));
        return {
          ackedIds: input.messages.map((item) => `${item.peerId}:${item.id}`),
        };
      },
      baseMs: 15,
      maxMs: 40,
      parkMs: 50,
    });
    queues.push(second);
    second.start();
    await viWaitUntil(() => secondSeen.includes("7"));
    expect(secondSeen).toEqual(["7"]);
  });

  it("não entrega a fila de um tenant para outro", async () => {
    let release: (value: { ackedIds: string[] }) => void = () => {};
    const gate = new Promise<{ ackedIds: string[] }>((resolve) => {
      release = resolve;
    });
    const seen: string[] = [];
    const queue = open(async (input) => {
      seen.push(input.tenantId);
      return gate;
    });
    const pending = queue.submit(batch());
    await viWaitUntil(() => seen.length === 1);
    await expect(queue.submit(batch({ tenantId: "outro" }))).rejects.toThrow(
      "tenant",
    );
    release({ ackedIds: ["99:7"] });
    await pending;
    expect(seen).toEqual(["leadforge"]);
  });

  it("pausa depois do limite e tenta de novo na janela seguinte", async () => {
    let calls = 0;
    const queue = open(
      async () => {
        calls += 1;
        if (calls < 3) return null;
        return { ackedIds: ["99:7"] };
      },
      { maxAttempts: 1, parkMs: 30 },
    );
    await queue.submit(batch());
    expect(calls).toBeGreaterThanOrEqual(3);
  });

  it("não deixa um POST que lança derrubar a fila", async () => {
    let calls = 0;
    const queue = open(async () => {
      calls += 1;
      if (calls === 1) throw new Error("rede");
      return { ackedIds: ["99:7"] };
    });
    await queue.submit(batch());
    expect(calls).toBe(2);
  });
});

async function viWaitUntil(check: () => boolean): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > 2_000) throw new Error("tempo esgotado");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
