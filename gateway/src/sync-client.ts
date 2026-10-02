import { env } from "./env";
import { logger } from "./logger";
import type { SessionEvent, WaChat, WaContact, WaMessage } from "./types";

const FLUSH_IDLE_MS = 400;
const FLUSH_MAX_WAIT_MS = 2000;
/**
 * Teto de itens por POST. Um snapshot de histórico tem milhares de mensagens —
 * mandar tudo num único corpo estourava o tempo do lado do Next.js (a ingestão
 * roda uma transação por lote) e o lote inteiro se perdia. Lotes pequenos e
 * sequenciais entregam o mesmo conteúdo sem nenhum ponto de falha total.
 */
const FLUSH_MAX_ITEMS = 300;
const FETCH_TIMEOUT_MS = 15000;
/** Backoff entre tentativas quando o webhook está fora ou recusando. */
const RETRY_BASE_MS = 2000;
const RETRY_MAX_MS = 60_000;
/**
 * Teto de lotes represados enquanto o Next.js não responde (~12k itens). Além
 * disso os mais antigos são descartados — o `POST /sessions/:id/sync/resync`
 * reconstrói o que faltar a partir do store local.
 */
const MAX_PENDING_BATCHES = 40;

interface SyncBatch {
  account: string;
  contacts: WaContact[];
  chats: WaChat[];
  messages: WaMessage[];
  deletedChatJids: string[];
  /** `@lid` → número do mesmo contato: o Postgres junta as duas conversas. */
  jidAliases: Array<{ from: string; to: string }>;
}

/**
 * Buffer que espelha conversas/mensagens/contatos no Postgres via webhook do
 * Next.js (POST /api/whatsapp-webhooks/wa-sync). Sem WPP_SYNC_WEBHOOK_URL/
 * SECRET configurados, ou se o Next.js estiver fora, o gateway segue
 * funcionando exatamente como hoje — o store.json local continua sendo a
 * fonte imediata do próprio gateway.
 *
 * Atenção ao operar: o painel lê conversas e histórico do Postgres, não do
 * gateway. Um lote que não chega aqui é uma conversa que não aparece lá — por
 * isso o envio é fatiado, tem retentativa com backoff e loga quando falha
 * (antes o erro era silencioso, e sync desligado parecia "sistema quebrado").
 */
export class SyncClient {
  private contacts = new Map<string, WaContact>();
  private chats = new Map<string, WaChat>();
  private messages = new Map<string, WaMessage>();
  private deletedChatJids = new Set<string>();
  private jidAliases = new Map<string, { from: string; to: string }>();
  /** Lotes já fatiados que falharam e serão retentados antes dos novos. */
  private pending: SyncBatch[] = [];
  private idleTimer: NodeJS.Timeout | null = null;
  private maxWaitTimer: NodeJS.Timeout | null = null;
  private retryTimer: NodeJS.Timeout | null = null;
  private retryDelayMs = 0;
  private flushing = false;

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

  /** Conversa `from` (@lid) é a mesma de `to` (número) — ver store.mergeChat. */
  enqueueJidAlias(from: string, to: string): void {
    this.jidAliases.set(from, { from, to });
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
    jidAliases: Array<{ from: string; to: string }> = [],
  ): void {
    // Reenviar as correspondências a cada reconexão é o que junta, no
    // Postgres, as conversas duplicadas de antes desta correção.
    for (const a of jidAliases) this.jidAliases.set(a.from, a);
    for (const c of chats) this.chats.set(c.id, c);
    for (const c of contacts) this.contacts.set(c.id, c);
    for (const msgs of messagesByChat) {
      for (const m of msgs) this.messages.set(m.id, m);
    }
    this.schedule();
  }

  private schedule(): void {
    if (!env.syncWebhookUrl || !env.syncWebhookSecret) return;
    // Em backoff: o timer de retentativa já vai drenar tudo o que entrou
    // nesse meio tempo — remarcar aqui furaria o intervalo de espera.
    if (this.retryTimer) return;

    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => void this.flush(), FLUSH_IDLE_MS);
    if (!this.maxWaitTimer) {
      this.maxWaitTimer = setTimeout(() => void this.flush(), FLUSH_MAX_WAIT_MS);
    }

    if (this.bufferedItems() >= FLUSH_MAX_ITEMS) void this.flush();
  }

  private bufferedItems(): number {
    return (
      this.jidAliases.size +
      this.contacts.size +
      this.chats.size +
      this.messages.size +
      this.deletedChatJids.size
    );
  }

  private clearTimers(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    if (this.maxWaitTimer) {
      clearTimeout(this.maxWaitTimer);
      this.maxWaitTimer = null;
    }
  }

  /**
   * Envia tudo o que está represado, em lotes de no máximo
   * `FLUSH_MAX_ITEMS`. Serializado: se já houver um envio em andamento, ele
   * mesmo drena o que chegar durante o percurso.
   */
  private async flush(): Promise<void> {
    this.clearTimers();
    if (this.flushing) return;
    if (!env.syncWebhookUrl || !env.syncWebhookSecret) return;

    this.flushing = true;
    try {
      for (;;) {
        const batch = this.pending.shift() ?? this.takeBatch();
        if (!batch) break;
        if (await this.post(batch)) {
          this.retryDelayMs = 0;
          continue;
        }
        // Falhou: devolve o lote pra frente da fila e espera o backoff em vez
        // de queimar o resto do buffer contra um destino que está fora.
        this.pending.unshift(batch);
        this.dropOverflow();
        this.scheduleRetry();
        break;
      }
    } finally {
      this.flushing = false;
    }
  }

  /**
   * Retira do buffer o próximo lote (até `FLUSH_MAX_ITEMS` itens), ou `null`
   * se não há nada. Contatos e conversas saem antes das mensagens para que o
   * lado do Postgres já conheça a conversa quando as mensagens chegarem.
   */
  private takeBatch(): SyncBatch | null {
    if (this.bufferedItems() === 0) return null;
    const batch: SyncBatch = {
      account: this.account,
      contacts: [],
      chats: [],
      messages: [],
      deletedChatJids: [],
      jidAliases: [],
    };
    let room = FLUSH_MAX_ITEMS;
    // Correspondências primeiro: o Postgres junta as conversas antes de
    // receber as mensagens que agora pertencem à do número.
    room -= drainMap(this.jidAliases, batch.jidAliases, room);
    room -= drainMap(this.contacts, batch.contacts, room);
    room -= drainMap(this.chats, batch.chats, room);
    room -= drainSet(this.deletedChatJids, batch.deletedChatJids, room);
    drainMap(this.messages, batch.messages, room);
    return batch;
  }

  private dropOverflow(): void {
    while (this.pending.length > MAX_PENDING_BATCHES) {
      this.pending.shift();
      logger.error(
        { session: this.account, pending: this.pending.length },
        "buffer de sync cheio — lote mais antigo descartado (use /sync/resync depois de restabelecer o Next.js)",
      );
    }
  }

  private scheduleRetry(): void {
    this.retryDelayMs = this.retryDelayMs
      ? Math.min(this.retryDelayMs * 2, RETRY_MAX_MS)
      : RETRY_BASE_MS;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.flush();
    }, this.retryDelayMs);
    this.retryTimer.unref?.();
  }

  /** `true` se o lote foi aceito; `false` (com log) em erro de rede ou HTTP. */
  private async post(batch: SyncBatch): Promise<boolean> {
    if (!env.syncWebhookUrl || !env.syncWebhookSecret) return false;
    const size = {
      contacts: batch.contacts.length,
      chats: batch.chats.length,
      messages: batch.messages.length,
      deleted: batch.deletedChatJids.length,
    };
    try {
      const res = await fetch(env.syncWebhookUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-wpp-sync-secret": env.syncWebhookSecret,
        },
        body: JSON.stringify(batch),
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!res.ok) {
        logger.warn(
          { session: this.account, status: res.status, ...size },
          "webhook de sync recusou o lote — histórico não chegou ao Postgres",
        );
        return false;
      }
      return true;
    } catch (err) {
      logger.warn(
        { session: this.account, err: (err as Error).message, ...size },
        "falha ao enviar lote de sync — será retentado",
      );
      return false;
    }
  }
}

/** Move até `room` entradas do mapa para `into`; devolve quantas moveu. */
function drainMap<T>(map: Map<string, T>, into: T[], room: number): number {
  if (room <= 0) return 0;
  let taken = 0;
  for (const [key, value] of map) {
    if (taken >= room) break;
    into.push(value);
    map.delete(key);
    taken++;
  }
  return taken;
}

/** Igual a `drainMap`, para o conjunto de conversas apagadas. */
function drainSet(set: Set<string>, into: string[], room: number): number {
  if (room <= 0) return 0;
  let taken = 0;
  for (const value of set) {
    if (taken >= room) break;
    into.push(value);
    set.delete(value);
    taken++;
  }
  return taken;
}
