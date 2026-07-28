import { env } from "./env";
import { logger } from "./logger";
import type { WaChat, WaContact, WaMessage } from "./types";

const FLUSH_DELAY_MS = 750;
const MAX_BATCH_ITEMS = 100;

interface SyncSnapshot {
  type: "snapshot";
  account: string;
  contacts?: WaContact[];
  chats?: WaChat[];
  messages?: WaMessage[];
  deletedChatIds?: string[];
}

/**
 * Fire-and-forget queue that mirrors the gateway cache into the panel database.
 * WhatsApp service must not depend on this request: if the panel is unavailable,
 * the gateway keeps sending/receiving and retries on later events.
 */
export class WaSyncQueue {
  private contacts = new Map<string, WaContact>();
  private chats = new Map<string, WaChat>();
  private messages = new Map<string, WaMessage>();
  private deletedChatIds = new Set<string>();
  private timer: NodeJS.Timeout | null = null;
  private flushing = false;

  constructor(private readonly account: string) {}

  snapshot(data: {
    contacts?: WaContact[];
    chats?: WaChat[];
    messages?: WaMessage[];
  }): void {
    for (const contact of data.contacts ?? []) {
      if (contact.id) this.contacts.set(contact.id, contact);
    }
    for (const chat of data.chats ?? []) {
      if (chat.id) this.chats.set(chat.id, chat);
    }
    for (const message of data.messages ?? []) {
      if (message.id && message.chatId) {
        this.messages.set(`${message.chatId}:${message.id}`, message);
      }
    }
    this.schedule();
  }

  contact(contact: WaContact): void {
    if (!contact.id) return;
    this.contacts.set(contact.id, contact);
    this.schedule();
  }

  chat(chat: WaChat): void {
    if (!chat.id) return;
    this.chats.set(chat.id, chat);
    this.schedule();
  }

  message(message: WaMessage): void {
    if (!message.id || !message.chatId) return;
    this.messages.set(`${message.chatId}:${message.id}`, message);
    this.schedule();
  }

  chatDeleted(chatId: string): void {
    if (!chatId) return;
    this.deletedChatIds.add(chatId);
    this.chats.delete(chatId);
    this.schedule();
  }

  private schedule(): void {
    if (!env.syncWebhookUrl || !env.syncWebhookSecret) return;
    if (this.totalItems() >= MAX_BATCH_ITEMS) {
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
      void this.flush();
      return;
    }
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, FLUSH_DELAY_MS);
  }

  private totalItems(): number {
    return (
      this.contacts.size +
      this.chats.size +
      this.messages.size +
      this.deletedChatIds.size
    );
  }

  private drain(): SyncSnapshot | null {
    if (this.totalItems() === 0) return null;
    const snapshot: SyncSnapshot = {
      type: "snapshot",
      account: this.account,
      contacts:
        this.contacts.size > 0 ? [...this.contacts.values()] : undefined,
      chats: this.chats.size > 0 ? [...this.chats.values()] : undefined,
      messages:
        this.messages.size > 0 ? [...this.messages.values()] : undefined,
      deletedChatIds:
        this.deletedChatIds.size > 0 ? [...this.deletedChatIds] : undefined,
    };
    this.contacts.clear();
    this.chats.clear();
    this.messages.clear();
    this.deletedChatIds.clear();
    return snapshot;
  }

  private restore(snapshot: SyncSnapshot): void {
    for (const contact of snapshot.contacts ?? []) this.contacts.set(contact.id, contact);
    for (const chat of snapshot.chats ?? []) this.chats.set(chat.id, chat);
    for (const message of snapshot.messages ?? []) {
      this.messages.set(`${message.chatId}:${message.id}`, message);
    }
    for (const chatId of snapshot.deletedChatIds ?? []) {
      this.deletedChatIds.add(chatId);
    }
  }

  private async flush(): Promise<void> {
    if (this.flushing) {
      this.schedule();
      return;
    }
    const snapshot = this.drain();
    if (!snapshot || !env.syncWebhookUrl || !env.syncWebhookSecret) return;

    this.flushing = true;
    try {
      const res = await fetch(env.syncWebhookUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-wpp-sync-secret": env.syncWebhookSecret,
        },
        body: JSON.stringify(snapshot),
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch (err) {
      this.restore(snapshot);
      logger.warn(
        { session: this.account, err: (err as Error).message },
        "falha ao sincronizar WhatsApp no Postgres",
      );
    } finally {
      this.flushing = false;
      if (this.totalItems() > 0) this.schedule();
    }
  }
}
