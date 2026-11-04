/**
 * Entrega com persistência local. A mensagem entra no disco antes da rede.
 * Falha, timeout e reinício tentam de novo, com backoff e um teto por ciclo.
 * O Nest confirma por `peerId:id`; reentrega repetida não duplica a linha.
 */

import { logger } from "../logger";
import type { OutboxItem } from "./outbox-store";
import { TelegramOutboxStore } from "./outbox-store";
import type { TgPrivateText } from "./private-message";

export interface TelegramDeliveryBatch {
  tenantId: string;
  accountId: string;
  messages: TgPrivateText[];
}

export interface TelegramDeliveryDeps {
  directory: string;
  sessionId: string;
  key: Buffer;
  post: (batch: TelegramDeliveryBatch) => Promise<{ ackedIds: string[] } | null>;
  now?: () => number;
  baseMs?: number;
  maxMs?: number;
  parkMs?: number;
  maxAttempts?: number;
  maxItems?: number;
}

interface Waiter {
  resolve: () => void;
  reject: (err: Error) => void;
}

const DEFAULTS = {
  baseMs: 2_000,
  maxMs: 60_000,
  parkMs: 15 * 60_000,
  maxAttempts: 8,
  maxItems: 1_000,
};

export function telegramAckKey(peerId: string, id: string): string {
  return `${peerId}:${id}`;
}

export class TelegramDelivery {
  private readonly store: TelegramOutboxStore;
  private readonly now: () => number;
  private readonly baseMs: number;
  private readonly maxMs: number;
  private readonly parkMs: number;
  private readonly maxAttempts: number;
  private readonly maxItems: number;
  private items: OutboxItem[] = [];
  private tenantId: string | null = null;
  private waiters = new Map<string, Waiter[]>();
  private timer: NodeJS.Timeout | null = null;
  private flushing = false;
  private again = false;
  private stopped = false;
  private generation = 0;
  private started = false;

  constructor(private readonly deps: TelegramDeliveryDeps) {
    this.store = new TelegramOutboxStore(deps.directory, deps.sessionId, deps.key);
    this.now = deps.now ?? Date.now;
    this.baseMs = deps.baseMs ?? DEFAULTS.baseMs;
    this.maxMs = deps.maxMs ?? DEFAULTS.maxMs;
    this.parkMs = deps.parkMs ?? DEFAULTS.parkMs;
    this.maxAttempts = deps.maxAttempts ?? DEFAULTS.maxAttempts;
    this.maxItems = deps.maxItems ?? DEFAULTS.maxItems;
  }

  /** Recupera o que ficou no disco no processo anterior. */
  start(): void {
    if (this.started) return;
    this.started = true;
    const stored = this.store.read();
    if (!stored || stored.items.length === 0) return;
    this.tenantId = stored.tenantId;
    this.items = stored.items;
    void this.flush();
  }

  /**
   * Persiste e só resolve quando o Nest confirma essas mensagens.
   * Outro tenant não entra na fila que já pertence a alguém.
   */
  async submit(input: TelegramDeliveryBatch): Promise<void> {
    if (input.messages.length === 0) return;
    if (this.stopped) throw new Error("cancelled");
    if (this.tenantId && this.tenantId !== input.tenantId) {
      logger.warn(
        { tgSession: this.deps.sessionId, code: "tenant" },
        "fila do Telegram recusou outro tenant",
      );
      throw new Error("tenant");
    }
    const pending: Promise<void>[] = [];
    for (const message of input.messages) {
      pending.push(this.track(input.tenantId, message));
    }
    this.tenantId = input.tenantId;
    this.persist();
    void this.flush();
    await Promise.all(pending);
  }

  /** Encerra os timers e deixa o arquivo para o próximo boot. */
  shutdown(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const waiting = [...this.waiters.values()].flat();
    this.waiters.clear();
    for (const waiter of waiting) waiter.reject(new Error("cancelled"));
  }

  /** Logout ou sessão revogada: nada pendente pode ser entregue depois. */
  discard(): void {
    this.generation += 1;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const waiting = [...this.waiters.values()].flat();
    this.waiters.clear();
    this.items = [];
    this.tenantId = null;
    this.store.wipe();
    for (const waiter of waiting) waiter.reject(new Error("cancelled"));
  }

  private track(tenantId: string, message: TgPrivateText): Promise<void> {
    const key = telegramAckKey(message.peerId, message.id);
    let item = this.items.find(
      (current) => telegramAckKey(current.peerId, current.id) === key,
    );
    if (!item) {
      if (this.items.length >= this.maxItems) {
        logger.warn(
          { tgSession: this.deps.sessionId, pending: this.items.length },
          "fila do Telegram cheia",
        );
        return Promise.reject(new Error("full"));
      }
      item = {
        ...message,
        tenantId,
        attempts: 0,
        notBefore: 0,
      };
      this.items.push(item);
    }
    return new Promise((resolve, reject) => {
      const list = this.waiters.get(key) ?? [];
      list.push({ resolve, reject });
      this.waiters.set(key, list);
    });
  }

  private persist(): void {
    if (!this.tenantId || this.items.length === 0) {
      this.store.wipe();
      return;
    }
    this.store.write(this.tenantId, this.items);
  }

  private async flush(): Promise<void> {
    if (this.flushing) {
      this.again = true;
      return;
    }
    this.flushing = true;
    try {
      do {
        this.again = false;
        const outcome = await this.sendDue();
        if (outcome !== "ok") break;
      } while (!this.stopped && (this.again || this.due().length > 0));
    } catch {
      for (const item of this.due()) this.fail(item);
      this.persist();
      this.armNext();
      logger.warn(
        { tgSession: this.deps.sessionId, pending: this.items.length },
        "entrega do Telegram adiada",
      );
    } finally {
      this.flushing = false;
      if (this.again && !this.stopped) void this.flush();
    }
  }

  private due(): OutboxItem[] {
    const now = this.now();
    return this.items.filter((item) => item.notBefore <= now).slice(0, 50);
  }

  private async sendDue(): Promise<"ok" | "retry" | "idle"> {
    const due = this.due();
    if (due.length === 0) {
      this.armNext();
      return "idle";
    }
    const tenantId = due[0]?.tenantId;
    if (!tenantId) return "idle";
    const batch = due.filter((item) => item.tenantId === tenantId);
    const generation = this.generation;
    const result = await this.deps.post({
      tenantId,
      accountId: this.deps.sessionId,
      messages: batch.map((item) => ({
        id: item.id,
        peerId: item.peerId,
        out: item.out,
        sentAt: item.sentAt,
        text: item.text,
        ...(item.peerName ? { peerName: item.peerName } : {}),
        ...(item.peerUsername ? { peerUsername: item.peerUsername } : {}),
      })),
    });
    if (generation !== this.generation || this.stopped) return "idle";
    if (!result) {
      for (const item of batch) this.fail(item);
      this.persist();
      this.armNext();
      logger.warn(
        { tgSession: this.deps.sessionId, pending: this.items.length },
        "entrega do Telegram adiada",
      );
      return "retry";
    }
    const acked = new Set(result.ackedIds);
    for (const item of batch) {
      if (acked.has(telegramAckKey(item.peerId, item.id))) this.settle(item);
      else this.fail(item);
    }
    this.persist();
    return "ok";
  }

  private fail(item: OutboxItem): void {
    item.attempts += 1;
    if (item.attempts >= this.maxAttempts) {
      item.attempts = 0;
      item.notBefore = this.now() + this.parkMs;
      logger.warn(
        { tgSession: this.deps.sessionId, pending: this.items.length },
        "entrega do Telegram pausada até a próxima janela",
      );
      return;
    }
    const delay = Math.min(this.baseMs * 2 ** (item.attempts - 1), this.maxMs);
    item.notBefore = this.now() + delay;
  }

  private settle(item: OutboxItem): void {
    const key = telegramAckKey(item.peerId, item.id);
    this.items = this.items.filter(
      (current) => telegramAckKey(current.peerId, current.id) !== key,
    );
    if (this.items.length === 0) this.tenantId = null;
    const waiting = this.waiters.get(key) ?? [];
    this.waiters.delete(key);
    for (const waiter of waiting) waiter.resolve();
  }

  private armNext(): void {
    if (this.stopped || this.items.length === 0) return;
    const next = Math.min(...this.items.map((item) => item.notBefore));
    this.arm(Math.max(0, next - this.now()));
  }

  private arm(delay: number): void {
    if (this.timer) clearTimeout(this.timer);
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, delay);
  }
}
