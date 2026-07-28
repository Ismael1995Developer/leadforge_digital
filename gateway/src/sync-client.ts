import { env } from "./env";
import type { SessionEvent, WaChat, WaContact, WaMessage } from "./types";

const FLUSH_IDLE_MS = 400;
const FLUSH_MAX_WAIT_MS = 2000;
const FLUSH_MAX_ITEMS = 300;
const FETCH_TIMEOUT_MS = 15000;

interface SyncBatch {
  account: string;
  contacts: WaContact[];
  chats: WaChat[];
  messages: WaMessage[];
  deletedChatJids: string[];
}

/**
 * Buffer fire-and-forget que espelha conversas/mensagens/contatos no Postgres
 * via webhook do Next.js (POST /api/whatsapp-webhooks/wa-sync). Sem
 * WPP_SYNC_WEBHOOK_URL/SECRET configurados, ou se o Next.js estiver fora, o
 * gateway segue funcionando exatamente como hoje — o Postgres é só um espelho
 * durável do que já vive no store.json local, nunca a fonte de verdade
 * imediata.
 */
export class SyncClient {
  private contacts = new Map<string, WaContact>();
  private chats = new Map<string, WaChat>();
  private messages = new Map<string, WaMessage>();
  private deletedChatJids = new Set<string>();
  private idleTimer: NodeJS.Timeout | null = null;
  private maxWaitTimer: NodeJS.Timeout | null = null;

  constructor(private readonly account: string) {}

  /**
   * Recebe o mesmo `SessionEvent` publicado no barramento da sessão (ver
   * `WaSession.emit`). Ignora `qr`/`status`/`presence` deliberadamente —
   * estado efêmero de conexão, sem modelo correspondente no Postgres.
   */
  ingest(event: SessionEvent): void {
    switch (event.type) {
      case "message":
        this.enqueueMessage(event.message);
        break;
      case "chat":
        this.enqueueChat(event.chat);
        break;
      case "chat-deleted":
        this.enqueueChatDeleted(event.chatId);
        break;
      default:
        break;
    }
  }

  enqueueContact(contact: WaContact): void {
    this.contacts.set(contact.id, contact);
    this.schedule();
  }

  enqueueChat(chat: WaChat): void {
    this.chats.set(chat.id, chat);
    this.schedule();
  }

  enqueueMessage(message: WaMessage): void {
    this.messages.set(message.id, message);
    this.schedule();
  }

  enqueueChatDeleted(jid: string): void {
    this.deletedChatJids.add(jid);
    this.schedule();
  }

  /** Snapshot local completo — usado na reconciliação ao (re)conectar. */
  enqueueSnapshot(
    chats: WaChat[],
    contacts: WaContact[],
    messagesByChat: WaMessage[][],
  ): void {
    for (const c of chats) this.chats.set(c.id, c);
    for (const c of contacts) this.contacts.set(c.id, c);
    for (const msgs of messagesByChat) {
      for (const m of msgs) this.messages.set(m.id, m);
    }
    this.schedule();
  }

  private schedule(): void {
    if (!env.syncWebhookUrl || !env.syncWebhookSecret) return;

    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => void this.flush(), FLUSH_IDLE_MS);
    if (!this.maxWaitTimer) {
      this.maxWaitTimer = setTimeout(() => void this.flush(), FLUSH_MAX_WAIT_MS);
    }

    const size =
      this.contacts.size +
      this.chats.size +
      this.messages.size +
      this.deletedChatJids.size;
    if (size >= FLUSH_MAX_ITEMS) void this.flush();
  }

  private async flush(): Promise<void> {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    if (this.maxWaitTimer) {
      clearTimeout(this.maxWaitTimer);
      this.maxWaitTimer = null;
    }

    if (
      this.contacts.size === 0 &&
      this.chats.size === 0 &&
      this.messages.size === 0 &&
      this.deletedChatJids.size === 0
    ) {
      return;
    }

    const batch: SyncBatch = {
      account: this.account,
      contacts: [...this.contacts.values()],
      chats: [...this.chats.values()],
      messages: [...this.messages.values()],
      deletedChatJids: [...this.deletedChatJids],
    };
    this.contacts.clear();
    this.chats.clear();
    this.messages.clear();
    this.deletedChatJids.clear();

    if (!env.syncWebhookUrl || !env.syncWebhookSecret) return;
    try {
      await fetch(env.syncWebhookUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-wpp-sync-secret": env.syncWebhookSecret,
        },
        body: JSON.stringify(batch),
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
    } catch {
      /* best-effort — store.json local continua a fonte imediata */
    }
  }
}
