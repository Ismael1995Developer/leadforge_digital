import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import makeWASocket, {
  Browsers,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  type AnyMessageContent,
  type ConnectionState,
  type WAMessage,
  type WAMessageKey,
  type WASocket,
} from "@whiskeysockets/baileys";
import type { Boom } from "@hapi/boom";
import { transcodeToOggOpus } from "./audio";
import { env } from "./env";
import { baileysLogger, logger } from "./logger";
import { SessionStore } from "./store";
import { SyncClient } from "./sync-client";
import type {
  SessionConfig,
  SessionEvent,
  SessionState,
  SessionStatus,
  WaChat,
  WaContact,
  WaLinkPreview,
  WaMessage,
  WaMessageType,
  WaPresenceValue,
} from "./types";

// Anti-ban: espaça os envios com um atraso base + jitter aleatório.
const SEND_MIN_DELAY_MS = 700;
const SEND_JITTER_MS = 900;
const RECONNECT_DELAY_MS = 2500;
// Reconexão automática com backoff — evita martelar um caminho de rede que já
// está falhando (ou parecer abuso pro WhatsApp). Depois de muitas falhas
// seguidas, para de tentar sozinho: melhor mostrar "desconectado" de forma
// honesta do que girar pra sempre sem nunca completar.
const RECONNECT_BACKOFF_MAX_MS = 60_000;
const MAX_AUTO_RECONNECT_ATTEMPTS = 6;
// Não responde automaticamente à mesma conversa mais de uma vez nesta janela.
const AUTO_REPLY_COOLDOWN_MS = 6 * 60 * 60 * 1000;
// Últimas mensagens (qualquer tipo) mantidas em memória — usadas para baixar
// mídia sob demanda e para citar/encaminhar/reagir (o Baileys exige o objeto
// bruto da mensagem original, não só os dados que guardamos no store).
const RAW_MESSAGE_CAP = 500;
// Retry da checagem de versão do WhatsApp Web (ponto comum de flakiness de rede).
const VERSION_FETCH_ATTEMPTS = 3;
const VERSION_FETCH_RETRY_MS = 1500;
const VERSION_FETCH_TIMEOUT_MS = 8000;
// Se uma tentativa de conexão ficar "conectando"/"qr" travada por mais que
// isso (sem nunca chegar a conectado/erro), a próxima chamada a start() força
// uma tentativa nova em vez de devolver o mesmo estado preso pra sempre.
const STALE_CONNECTING_MS = 25000;
// Cache de foto de perfil — evita bater no WhatsApp a cada render da lista.
const AVATAR_TTL_MS = 30 * 60 * 1000;

/**
 * Uma conexão de WhatsApp (uma conta). Encapsula o socket Baileys, o ciclo de
 * vida (QR → conectando → conectado → reconexão), a ingestão de mensagens para o
 * store e o envio de texto. Publica eventos no `emitter` (consumidos pelo SSE).
 */
export class WaSession {
  readonly id: string;
  readonly emitter = new EventEmitter();
  private readonly dir: string;
  private readonly store: SessionStore;
  private readonly syncClient: SyncClient;
  private sock: WASocket | null = null;
  private status: SessionStatus = "disconnected";
  private qr: string | undefined;
  private phone: string | undefined;
  private starting = false;
  private closedByUser = false;
  /** Tentativas automáticas seguidas sem sucesso (zera em conexão manual/bem-sucedida). */
  private reconnectAttempts = 0;
  /** Timestamp de quando a tentativa de conexão atual começou (detecta travas). */
  private connectingSince: number | undefined;
  private lastSendAt = 0;
  private config: SessionConfig;
  private readonly configFile: string;
  private autoRepliedAt = new Map<string, number>();
  private rawMessages = new Map<string, WAMessage>();
  private groupNames = new Map<string, string>();
  private groupNameFetching = new Set<string>();
  private avatarCache = new Map<string, { url: string | null; at: number }>();

  constructor(id: string, sessionsDir: string) {
    this.id = id;
    this.dir = path.join(sessionsDir, id);
    fs.mkdirSync(this.dir, { recursive: true });
    this.store = new SessionStore(this.dir, env.maxMessagesPerChat);
    this.syncClient = new SyncClient(this.id);
    this.configFile = path.join(this.dir, "config.json");
    this.config = this.loadConfig();
    this.emitter.setMaxListeners(50);
  }

  getStore(): SessionStore {
    return this.store;
  }

  getConfig(): SessionConfig {
    return this.config;
  }

  setConfig(patch: Partial<SessionConfig>): SessionConfig {
    this.config = { ...this.config, ...patch };
    this.saveConfig();
    this.emit({ type: "status", state: this.state() });
    return this.config;
  }

  private loadConfig(): SessionConfig {
    try {
      const parsed = JSON.parse(
        fs.readFileSync(this.configFile, "utf8"),
      ) as Partial<SessionConfig>;
      return {
        autoReply: Boolean(parsed.autoReply),
        displayName: parsed.displayName,
        autoReplyText: parsed.autoReplyText,
        notify: parsed.notify !== false,
      };
    } catch {
      return { autoReply: false, notify: true };
    }
  }

  private saveConfig(): void {
    try {
      fs.writeFileSync(this.configFile, JSON.stringify(this.config));
    } catch {
      /* ignora falha de disco */
    }
  }

  state(): SessionState {
    return {
      id: this.id,
      status: this.status,
      phone: this.phone,
      qr: this.qr,
      displayName: this.config.displayName,
      notify: this.config.notify,
      updatedAt: Date.now(),
    };
  }

  private emit(event: SessionEvent): void {
    this.emitter.emit("event", event);
    this.syncClient.ingest(event);
  }

  /** Salva o contato no cache local e replica pro Postgres (fire-and-forget). */
  private syncContact(contact: WaContact): void {
    this.store.upsertContact(contact);
    this.syncClient.enqueueContact(contact);
  }

  /**
   * Reenfileira o snapshot local completo (conversas, contatos, últimas
   * mensagens de cada uma) pro webhook de sync. Chamado a cada reconexão —
   * como o lado Postgres faz upsert idempotente, reenviar dados já
   * sincronizados é inofensivo, e isso cobre sozinho o backfill do que já
   * está em store.json sem precisar de script de migração separado.
   */
  private reconcileToSync(): void {
    const chats = this.store.getChats();
    const contacts = this.store.getContacts();
    const messagesByChat = chats.map((c) =>
      this.store.getMessages(c.id, env.maxMessagesPerChat),
    );
    this.syncClient.enqueueSnapshot(chats, contacts, messagesByChat);
  }

  /** Redispara a reconciliação sem exigir uma reconexão completa (ver POST /sessions/:id/sync/resync). */
  resync(): void {
    this.reconcileToSync();
  }

  private setStatus(status: SessionStatus, extra?: { qr?: string; phone?: string }): void {
    this.status = status;
    if (extra && "qr" in extra) this.qr = extra.qr;
    if (extra?.phone) this.phone = extra.phone;
    if (status === "connected") this.qr = undefined;
    if (status === "disconnected") {
      this.qr = undefined;
      this.phone = undefined;
    }
    if (status === "connected" || status === "disconnected") {
      this.connectingSince = undefined;
    }
    this.emit({ type: "status", state: this.state() });
  }

  /**
   * Busca a versão do WhatsApp Web com retry curto — é uma chamada de rede
   * (à CDN do Baileys) e o ponto mais comum de flakiness ao reconectar.
   */
  private async fetchVersionWithRetry(): ReturnType<typeof fetchLatestBaileysVersion> {
    let lastErr: unknown;
    for (let attempt = 1; attempt <= VERSION_FETCH_ATTEMPTS; attempt++) {
      try {
        return await withTimeout(
          fetchLatestBaileysVersion(),
          VERSION_FETCH_TIMEOUT_MS,
          "checagem de versão sem resposta",
        );
      } catch (err) {
        lastErr = err;
        if (attempt < VERSION_FETCH_ATTEMPTS) {
          await new Promise((resolve) => setTimeout(resolve, VERSION_FETCH_RETRY_MS));
        }
      }
    }
    throw lastErr;
  }

  /**
   * Inicia (ou retoma) a conexão. Idempotente enquanto já ativa.
   * Lança em caso de falha não-recuperável (rede, disco, etc.) — quem chama
   * (rota HTTP) deve propagar isso como erro real; nunca engolir aqui, senão
   * a UI acha que "clicar em conectar" não fez nada.
   *
   * `isRetry`: true quando chamado pelo próprio reconector automático (não
   * zera o contador de tentativas); false/omitido para chamadas manuais
   * (clique do usuário, retomada no boot) — sempre dá um conjunto novo de
   * tentativas.
   */
  async start(opts?: { isRetry?: boolean }): Promise<SessionState> {
    if (!opts?.isRetry) this.reconnectAttempts = 0;
    if (this.sock && this.status === "connected") {
      return this.state();
    }
    if (this.sock && (this.status === "connecting" || this.status === "qr")) {
      const age = Date.now() - (this.connectingSince ?? 0);
      if (age < STALE_CONNECTING_MS) {
        return this.state(); // tentativa recente em andamento — não interromper
      }
      // Presa há tempo demais sem conectar nem falhar (ex.: promise pendurada
      // antes do timeout entrar em vigor) — descarta e tenta uma vez do zero.
      logger.warn(
        { session: this.id, ageMs: age },
        "sessão presa tentando conectar — forçando nova tentativa",
      );
      try {
        this.sock.end(undefined);
      } catch {
        /* ignora */
      }
      this.sock = null;
    }
    if (this.starting) return this.state();
    this.starting = true;
    this.closedByUser = false;
    try {
      const { state, saveCreds } = await step(
        () => useMultiFileAuthState(this.dir),
        "falha ao ler credenciais salvas",
      );
      const { version } = await step(
        () => this.fetchVersionWithRetry(),
        "falha ao checar versão do WhatsApp",
      );

      const sock = makeWASocket({
        version,
        auth: state,
        // pino satisfaz a interface do Baileys; cast evita atrito de tipos.
        logger: baileysLogger as never,
        browser: Browsers.appropriate("Desktop"),
        markOnlineOnConnect: false, // anti-ban + mantém notificações no celular
        syncFullHistory: env.syncFullHistory,
        generateHighQualityLinkPreview: false,
      });
      this.sock = sock;
      this.connectingSince = Date.now();
      this.setStatus("connecting");

      sock.ev.on("creds.update", saveCreds);
      sock.ev.on("connection.update", (u) => this.onConnectionUpdate(u));
      sock.ev.on("messaging-history.set", (h) => {
        for (const c of h.contacts ?? []) {
          if (c.id) {
            this.syncContact({
              id: c.id,
              name: c.name ?? undefined,
              notify: c.notify ?? undefined,
            });
          }
        }
        for (const chat of h.chats ?? []) this.ingestChatMeta(chat);
        for (const msg of h.messages ?? []) this.ingestMessage(msg, false);
      });
      sock.ev.on("messages.upsert", ({ messages, type }) => {
        if (type !== "notify" && type !== "append") return;
        for (const msg of messages) this.ingestMessage(msg, type === "notify");
      });
      sock.ev.on("contacts.upsert", (contacts) => {
        for (const c of contacts) {
          this.syncContact({
            id: c.id,
            name: c.name ?? undefined,
            notify: c.notify ?? undefined,
          });
        }
      });
      sock.ev.on("contacts.update", (contacts) => {
        for (const c of contacts) {
          if (c.id) {
            this.syncContact({
              id: c.id,
              name: c.name ?? undefined,
              notify: c.notify ?? undefined,
            });
          }
        }
      });
      sock.ev.on("messages.update", (updates) => {
        for (const u of updates) this.handleMessageUpdate(u);
      });
      sock.ev.on("messages.reaction", (reactions) => {
        for (const r of reactions) this.handleReactionEvent(r);
      });
      sock.ev.on("presence.update", (u) => this.handlePresenceUpdate(u));
    } catch (err) {
      logger.error(
        { session: this.id, err: (err as Error).message },
        "falha ao iniciar sessão",
      );
      this.sock = null;
      this.setStatus("disconnected");
      // Propaga: a rota HTTP precisa devolver um erro real, senão a UI acha
      // que "conectar" não fez nada (o botão parecia travado após um logout).
      throw err;
    } finally {
      this.starting = false;
    }
    return this.state();
  }

  private onConnectionUpdate(update: Partial<ConnectionState>): void {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      this.setStatus("qr", { qr });
      this.emit({ type: "qr", qr });
    }

    if (connection === "open") {
      const jid = this.sock?.user?.id ?? "";
      this.reconnectAttempts = 0;
      this.setStatus("connected", { phone: jid ? jidToNumber(jid) : undefined });
      logger.info({ session: this.id, phone: this.phone }, "sessão conectada");
      this.reconcileToSync();
    } else if (connection === "close") {
      const statusCode = (lastDisconnect?.error as Boom | undefined)?.output?.statusCode;
      const loggedOut = statusCode === DisconnectReason.loggedOut;
      this.sock = null;
      if (loggedOut || this.closedByUser) {
        this.setStatus("disconnected");
        logger.warn({ session: this.id }, "sessão encerrada");
        return;
      }

      this.reconnectAttempts += 1;
      if (this.reconnectAttempts > MAX_AUTO_RECONNECT_ATTEMPTS) {
        // Rede/servidor não estabiliza (ex.: timeout repetido) — parar de
        // martelar sozinho. O usuário vê "desconectado" e pode tentar nas
        // Configurações quando quiser (isso zera o contador de novo).
        logger.error(
          { session: this.id, attempts: this.reconnectAttempts, statusCode },
          "muitas falhas de reconexão seguidas — parando tentativas automáticas",
        );
        this.setStatus("disconnected");
        return;
      }

      const delay = Math.min(
        RECONNECT_DELAY_MS * 2 ** (this.reconnectAttempts - 1),
        RECONNECT_BACKOFF_MAX_MS,
      );
      this.setStatus("connecting");
      logger.warn(
        { session: this.id, statusCode, attempt: this.reconnectAttempts, delayMs: delay },
        "conexão caiu — reconectando",
      );
      setTimeout(() => {
        void this.start({ isRetry: true });
      }, delay);
    }
  }

  private ingestChatMeta(chat: { id?: string | null; name?: string | null; unreadCount?: number | null; conversationTimestamp?: unknown }): void {
    const jid = chat.id;
    if (!jid || jid === "status@broadcast") return;
    const ts = toNum(chat.conversationTimestamp);
    const existing = this.store.getChat(jid);
    const stored = this.store.upsertChat({
      id: jid,
      name:
        this.store.contactName(jid) ||
        chat.name ||
        existing?.name ||
        this.lastResortName(jid),
      isGroup: jid.endsWith("@g.us"),
      timestamp: existing ? Math.max(existing.timestamp, ts) : ts,
      lastText: existing?.lastText ?? "",
      lastFromMe: existing?.lastFromMe ?? false,
      unread: toNum(chat.unreadCount) || existing?.unread || 0,
    });
    // Conversa vinda do histórico (`messaging-history.set`): não vai pro SSE
    // (o painel não está esperando por ela), mas precisa ir pro Postgres —
    // é de lá que a lista de conversas do painel é lida.
    this.syncClient.enqueueChat(stored);
  }

  private ingestMessage(msg: WAMessage, live: boolean): void {
    const jid = msg.key?.remoteJid;
    if (!jid || jid === "status@broadcast") return;

    const fromMe = Boolean(msg.key?.fromMe);
    const id = msg.key?.id ?? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const timestamp = toNum(msg.messageTimestamp) || Math.floor(Date.now() / 1000);
    const { text, type, mimetype, fileName, linkPreview } = extractContent(msg);
    const pushName = msg.pushName ?? undefined;
    const ctx = extractContextInfo(msg);
    const quotedMeta = ctx?.stanzaId
      ? this.buildQuotedMeta(jid, ctx.stanzaId, ctx.quotedMessage, ctx.participant)
      : undefined;

    const waMsg: WaMessage = {
      id,
      chatId: jid,
      fromMe,
      timestamp,
      text,
      type,
      pushName,
      mimetype,
      fileName,
      linkPreview,
      ...quotedMeta,
    };
    // Cacheia toda mensagem (não só mídia) — necessário para citar/encaminhar/
    // reagir depois, que exigem o proto bruto original.
    this.cacheRaw(id, msg);
    const isNew = this.store.addMessage(waMsg);
    if (!isNew) return;

    const existing = this.store.getChat(jid);
    // O histórico chega fora de ordem: só uma mensagem mais nova que a última
    // já conhecida pode virar a "última mensagem" da conversa. Sem isso, o
    // backfill jogava um texto antigo (e um timestamp velho) na lista, e a
    // ordenação das conversas embaralhava.
    const isLatest = !existing || timestamp >= existing.timestamp;
    const chat: WaChat = {
      id: jid,
      name:
        this.store.contactName(jid) ||
        pushName ||
        existing?.name ||
        this.lastResortName(jid),
      isGroup: jid.endsWith("@g.us"),
      timestamp: isLatest ? timestamp : existing.timestamp,
      lastText: isLatest ? text || placeholderFor(type) : existing.lastText,
      lastFromMe: isLatest ? fromMe : existing.lastFromMe,
      unread: live && !fromMe ? (existing?.unread ?? 0) + 1 : (existing?.unread ?? 0),
    };
    const stored = this.store.upsertChat(chat);

    if (live) {
      this.emit({ type: "message", message: waMsg });
      this.emit({ type: "chat", chat: stored });
      if (!fromMe) {
        void this.maybeAutoReply(jid);
        void this.notifyFlowWebhook(jid);
      }
    } else {
      // Histórico (`messaging-history.set`) e mensagens espelhadas do celular
      // (`messages.upsert` type "append"): fora do SSE de propósito — o painel
      // não deve notificar mensagem velha —, mas vão pro Postgres, que é de
      // onde o painel lê o histórico da conversa. Era exatamente isto que
      // faltava: sem este enfileiramento, tudo que o WhatsApp mandava de
      // histórico morria no store.json local e nunca chegava ao painel.
      this.syncClient.enqueueMessage(waMsg);
      this.syncClient.enqueueChat(stored);
    }
  }

  /** Status de entrega/leitura (✓✓) de uma mensagem que já enviamos. */
  private handleMessageUpdate(u: { key: { remoteJid?: string | null; id?: string | null }; update: Partial<WAMessage> }): void {
    const jid = u.key.remoteJid;
    const id = u.key.id;
    const status = (u.update as { status?: number }).status;
    if (!jid || !id || status === undefined) return;
    const updated = this.store.updateMessageStatus(jid, id, status);
    if (updated) this.emit({ type: "message", message: updated });
  }

  /** Reação (adicionada ou removida) de qualquer um dos lados a uma mensagem. */
  private handleReactionEvent(r: {
    key: { remoteJid?: string | null; id?: string | null };
    reaction: {
      text?: string | null;
      key?: { fromMe?: boolean | null; participant?: string | null } | null;
    };
  }): void {
    const jid = r.key.remoteJid;
    const id = r.key.id;
    if (!jid || !id) return;
    const fromMe = Boolean(r.reaction.key?.fromMe);
    const participant = r.reaction.key?.participant || (fromMe ? "__me__" : jid);
    const emoji = r.reaction.text ?? "";
    const updated = this.store.setReaction(jid, id, participant, fromMe, emoji);
    if (updated) this.emit({ type: "message", message: updated });
  }

  /** "Digitando…"/"gravando…"/"online" de quem está do outro lado da conversa. */
  private handlePresenceUpdate(u: {
    id: string;
    presences: Record<string, { lastKnownPresence: WaPresenceValue }>;
  }): void {
    const values = Object.values(u.presences).map((p) => p.lastKnownPresence);
    const priority: WaPresenceValue[] = [
      "composing",
      "recording",
      "available",
      "paused",
      "unavailable",
    ];
    const presence = priority.find((p) => values.includes(p)) ?? "unavailable";
    this.emit({ type: "presence", chatId: u.id, presence });
  }

  /** Envia uma mensagem de texto. Lança se a sessão não estiver conectada. */
  async send(jidInput: string, text: string, quotedId?: string): Promise<WaMessage> {
    if (!this.sock || this.status !== "connected") {
      throw new Error("Sessão não conectada");
    }
    const jid = normalizeJid(jidInput);
    const { raw: quotedRaw, meta: quotedMeta } = this.resolveOutgoingQuote(jid, quotedId);
    await this.throttle();
    const sent = await this.sock.sendMessage(
      jid,
      { text },
      quotedRaw ? { quoted: quotedRaw } : undefined,
    );

    const waMsg: WaMessage = {
      id: sent?.key?.id ?? `${Date.now()}`,
      chatId: jid,
      fromMe: true,
      timestamp: toNum(sent?.messageTimestamp) || Math.floor(Date.now() / 1000),
      text,
      type: "text",
      ...quotedMeta,
    };
    if (sent) this.cacheRaw(waMsg.id, sent);
    this.store.addMessage(waMsg);

    const existing = this.store.getChat(jid);
    const chat: WaChat = {
      id: jid,
      name:
        existing?.name || this.store.contactName(jid) || this.lastResortName(jid),
      isGroup: jid.endsWith("@g.us"),
      timestamp: waMsg.timestamp,
      lastText: text,
      lastFromMe: true,
      unread: 0,
    };
    this.emit({ type: "message", message: waMsg });
    this.emit({ type: "chat", chat: this.store.upsertChat(chat) });
    return waMsg;
  }

  /**
   * Fallback final do nome quando não há contato/pushName resolvido. Para
   * grupos, dispara a busca do assunto real (assíncrona) e devolve um nome
   * temporário — o chat já salvo é corrigido assim que o assunto chega.
   */
  private lastResortName(jid: string): string {
    if (jid.endsWith("@g.us")) {
      this.ensureGroupName(jid);
      return this.groupNames.get(jid) ?? "Grupo";
    }
    return jidToNumber(jid);
  }

  /** Busca o assunto (nome) real do grupo em segundo plano e corrige o chat. */
  private ensureGroupName(jid: string): void {
    if (this.groupNames.has(jid) || this.groupNameFetching.has(jid) || !this.sock) {
      return;
    }
    this.groupNameFetching.add(jid);
    this.sock
      .groupMetadata(jid)
      .then((meta) => {
        if (!meta?.subject) return;
        this.groupNames.set(jid, meta.subject);
        const chat = this.store.getChat(jid);
        if (chat && chat.name !== meta.subject) {
          const updated: WaChat = { ...chat, name: meta.subject };
          this.emit({ type: "chat", chat: this.store.upsertChat(updated) });
        }
      })
      .catch(() => {
        /* sem permissão ou grupo indisponível — mantém o fallback */
      })
      .finally(() => this.groupNameFetching.delete(jid));
  }

  /** Foto de perfil (contato ou grupo). `null` = sem foto ou privacidade bloqueou. */
  async getAvatarUrl(jid: string): Promise<string | null> {
    const cached = this.avatarCache.get(jid);
    if (cached && Date.now() - cached.at < AVATAR_TTL_MS) return cached.url;
    if (!this.sock) return null;
    let url: string | null = null;
    try {
      url = (await this.sock.profilePictureUrl(jid, "preview")) ?? null;
    } catch {
      url = null;
    }
    this.avatarCache.set(jid, { url, at: Date.now() });
    return url;
  }

  private cacheRaw(id: string, msg: WAMessage): void {
    this.rawMessages.set(id, msg);
    if (this.rawMessages.size > RAW_MESSAGE_CAP) {
      const oldest = this.rawMessages.keys().next().value;
      if (oldest) this.rawMessages.delete(oldest);
    }
  }

  /**
   * Metadados de citação (texto/tipo/autor) para exibição no balão — busca
   * primeiro no nosso store (mais confiável); se a mensagem citada já não
   * está mais lá (ex.: além do limite por conversa), tenta extrair do proto
   * bruto que veio junto no `contextInfo` (só disponível pra mensagens
   * recebidas, que trazem a citação embutida).
   */
  private buildQuotedMeta(
    jid: string,
    stanzaId: string,
    fallbackProto?: unknown,
    participant?: string,
  ):
    | { quotedId: string; quotedText: string; quotedFromMe: boolean; quotedType: WaMessageType }
    | undefined {
    const stored = this.store.getMessageById(jid, stanzaId);
    if (stored) {
      return {
        quotedId: stanzaId,
        quotedText: stored.text || placeholderFor(stored.type),
        quotedFromMe: stored.fromMe,
        quotedType: stored.type,
      };
    }
    if (fallbackProto) {
      const { text, type } = extractContent({
        message: fallbackProto,
      } as unknown as WAMessage);
      const quotedFromMe = Boolean(
        participant && this.phone && jidToNumber(participant) === this.phone,
      );
      return { quotedId: stanzaId, quotedText: text || placeholderFor(type), quotedFromMe, quotedType: type };
    }
    return undefined;
  }

  /** Resolve o que precisamos para enviar `quoted` ao Baileys + exibir a citação. */
  private resolveOutgoingQuote(
    jid: string,
    quotedId?: string,
  ): {
    raw?: WAMessage;
    meta?: { quotedId: string; quotedText: string; quotedFromMe: boolean; quotedType: WaMessageType };
  } {
    if (!quotedId) return {};
    return {
      raw: this.rawMessages.get(quotedId),
      meta: this.buildQuotedMeta(jid, quotedId),
    };
  }

  /** Baixa a mídia de uma mensagem sob demanda (não persiste em disco). */
  async downloadMedia(
    id: string,
  ): Promise<{ buffer: Buffer; mimetype: string; fileName?: string } | null> {
    const msg = this.rawMessages.get(id);
    if (!msg || !this.sock) return null;
    const buffer = (await downloadMediaMessage(
      msg,
      "buffer",
      {},
      {
        logger: baileysLogger as never,
        reuploadRequest: this.sock.updateMediaMessage,
      },
    )) as Buffer;
    const { type, mimetype, fileName } = extractContent(msg);
    return { buffer, mimetype: mimetype || defaultMime(type), fileName };
  }

  /** Envia um arquivo (imagem/vídeo/áudio/documento). */
  async sendMedia(
    jidInput: string,
    opts: {
      buffer: Buffer;
      mimetype: string;
      fileName?: string;
      caption?: string;
      quotedId?: string;
    },
  ): Promise<WaMessage> {
    if (!this.sock || this.status !== "connected") {
      throw new Error("Sessão não conectada");
    }
    const jid = normalizeJid(jidInput);
    const { raw: quotedRaw, meta: quotedMeta } = this.resolveOutgoingQuote(
      jid,
      opts.quotedId,
    );
    await this.throttle();
    const kind = mediaKind(opts.mimetype);
    const caption = opts.caption?.trim() || undefined;

    let content: AnyMessageContent;
    if (kind === "image") {
      content = { image: opts.buffer, caption, mimetype: opts.mimetype };
    } else if (kind === "video") {
      content = { video: opts.buffer, caption, mimetype: opts.mimetype };
    } else if (kind === "audio") {
      content = { audio: opts.buffer, mimetype: opts.mimetype || "audio/mpeg" };
    } else {
      content = {
        document: opts.buffer,
        mimetype: opts.mimetype || "application/octet-stream",
        fileName: opts.fileName || "arquivo",
        caption,
      };
    }

    const sent = await this.sock.sendMessage(
      jid,
      content,
      quotedRaw ? { quoted: quotedRaw } : undefined,
    );
    const id = sent?.key?.id ?? `${Date.now()}`;
    if (sent) this.cacheRaw(id, sent);

    const waMsg: WaMessage = {
      id,
      chatId: jid,
      fromMe: true,
      timestamp: toNum(sent?.messageTimestamp) || Math.floor(Date.now() / 1000),
      text: caption ?? "",
      type: kind,
      mimetype: opts.mimetype,
      fileName: opts.fileName,
      ...quotedMeta,
    };
    this.store.addMessage(waMsg);

    const existing = this.store.getChat(jid);
    const chat: WaChat = {
      id: jid,
      name:
        existing?.name || this.store.contactName(jid) || this.lastResortName(jid),
      isGroup: jid.endsWith("@g.us"),
      timestamp: waMsg.timestamp,
      lastText: caption || placeholderFor(kind),
      lastFromMe: true,
      unread: 0,
    };
    this.emit({ type: "message", message: waMsg });
    this.emit({ type: "chat", chat: this.store.upsertChat(chat) });
    return waMsg;
  }

  /**
   * Envia uma nota de voz (ptt). O buffer de entrada vem cru do navegador
   * (webm/opus ou mp4/aac) e é transcodificado para ogg/opus antes do envio —
   * formato exigido pelo WhatsApp para a nota de voz.
   */
  async sendVoice(
    jidInput: string,
    rawAudio: Buffer,
    quotedId?: string,
  ): Promise<WaMessage> {
    if (!this.sock || this.status !== "connected") {
      throw new Error("Sessão não conectada");
    }
    const jid = normalizeJid(jidInput);
    const { raw: quotedRaw, meta: quotedMeta } = this.resolveOutgoingQuote(
      jid,
      quotedId,
    );
    const ogg = await transcodeToOggOpus(rawAudio);
    await this.throttle();

    const sent = await this.sock.sendMessage(
      jid,
      { audio: ogg, mimetype: "audio/ogg; codecs=opus", ptt: true },
      quotedRaw ? { quoted: quotedRaw } : undefined,
    );
    const id = sent?.key?.id ?? `${Date.now()}`;
    if (sent) this.cacheRaw(id, sent);

    const waMsg: WaMessage = {
      id,
      chatId: jid,
      fromMe: true,
      timestamp: toNum(sent?.messageTimestamp) || Math.floor(Date.now() / 1000),
      text: "",
      type: "audio",
      mimetype: "audio/ogg; codecs=opus",
      ...quotedMeta,
    };
    this.store.addMessage(waMsg);

    const existing = this.store.getChat(jid);
    const chat: WaChat = {
      id: jid,
      name: existing?.name || this.store.contactName(jid) || jidToNumber(jid),
      isGroup: jid.endsWith("@g.us"),
      timestamp: waMsg.timestamp,
      lastText: placeholderFor("audio"),
      lastFromMe: true,
      unread: 0,
    };
    this.emit({ type: "message", message: waMsg });
    this.emit({ type: "chat", chat: this.store.upsertChat(chat) });
    return waMsg;
  }

  /**
   * Encaminha uma mensagem já conhecida (cache de bruta) para outra conversa.
   * Exige que a mensagem original ainda esteja no cache em memória — mesma
   * limitação de `downloadMedia` (não persistimos o proto bruto em disco).
   */
  async forwardMessage(id: string, toJidInput: string): Promise<WaMessage> {
    if (!this.sock || this.status !== "connected") {
      throw new Error("Sessão não conectada");
    }
    const raw = this.rawMessages.get(id);
    if (!raw) {
      throw new Error("Mensagem não está mais disponível para encaminhar.");
    }
    const toJid = normalizeJid(toJidInput);
    await this.throttle();
    const sent = await this.sock.sendMessage(toJid, { forward: raw });

    const { text, type, mimetype, fileName } = extractContent(raw);
    const waId = sent?.key?.id ?? `${Date.now()}`;
    if (sent) this.cacheRaw(waId, sent);

    const waMsg: WaMessage = {
      id: waId,
      chatId: toJid,
      fromMe: true,
      timestamp: toNum(sent?.messageTimestamp) || Math.floor(Date.now() / 1000),
      text,
      type,
      mimetype,
      fileName,
    };
    this.store.addMessage(waMsg);

    const existing = this.store.getChat(toJid);
    const chat: WaChat = {
      id: toJid,
      name:
        existing?.name ||
        this.store.contactName(toJid) ||
        this.lastResortName(toJid),
      isGroup: toJid.endsWith("@g.us"),
      timestamp: waMsg.timestamp,
      lastText: text || placeholderFor(type),
      lastFromMe: true,
      unread: 0,
    };
    this.emit({ type: "message", message: waMsg });
    this.emit({ type: "chat", chat: this.store.upsertChat(chat) });
    return waMsg;
  }

  /**
   * Apaga uma mensagem. `mode: "me"` só remove localmente (nosso cache);
   * `mode: "everyone"` revoga no WhatsApp — só permitido em mensagens
   * enviadas por nós (mesma regra do app oficial).
   */
  async deleteMessage(
    jid: string,
    id: string,
    mode: "me" | "everyone",
  ): Promise<WaMessage> {
    const msg = this.store.getMessageById(jid, id);
    if (!msg) throw new Error("Mensagem não encontrada.");
    if (mode === "everyone") {
      if (!msg.fromMe) {
        throw new Error(
          "Só é possível apagar para todos mensagens enviadas por você.",
        );
      }
      if (!this.sock || this.status !== "connected") {
        throw new Error("Sessão não conectada");
      }
      const raw = this.rawMessages.get(id);
      const key = raw?.key ?? { remoteJid: jid, id, fromMe: true };
      await this.sock.sendMessage(jid, { delete: key });
    }
    const updated = this.store.markDeleted(jid, id);
    if (!updated) throw new Error("Mensagem não encontrada.");
    this.emit({ type: "message", message: updated });
    return updated;
  }

  /** Reage (ou remove, com `emoji: ""`) a uma mensagem — a nossa reação. */
  async react(jid: string, id: string, emoji: string): Promise<WaMessage> {
    if (!this.sock || this.status !== "connected") {
      throw new Error("Sessão não conectada");
    }
    const msg = this.store.getMessageById(jid, id);
    if (!msg) throw new Error("Mensagem não encontrada.");
    const raw = this.rawMessages.get(id);
    const key = raw?.key ?? { remoteJid: jid, id, fromMe: msg.fromMe };
    await this.sock.sendMessage(jid, { react: { text: emoji, key } });
    const updated = this.store.setReaction(jid, id, "__me__", true, emoji);
    if (!updated) throw new Error("Mensagem não encontrada.");
    this.emit({ type: "message", message: updated });
    return updated;
  }

  /** Verifica se um número está no WhatsApp e devolve o JID canônico. */
  async checkNumber(number: string): Promise<{ exists: boolean; jid?: string }> {
    if (!this.sock || this.status !== "connected") {
      throw new Error("Sessão não conectada");
    }
    const digits = number.replace(/\D/g, "");
    if (!digits) return { exists: false };
    const results = await this.sock.onWhatsApp(digits);
    const first = results?.[0];
    if (first?.exists && first.jid) return { exists: true, jid: first.jid };
    return { exists: false };
  }

  /** Zera o contador de não-lidas e avisa o WhatsApp (recibo de leitura real). */
  markRead(jid: string): void {
    const unreadCount = this.store.getChat(jid)?.unread ?? 0;
    if (unreadCount > 0) void this.sendReadReceipt(jid, unreadCount);

    const chat = this.store.markRead(jid);
    if (chat) this.emit({ type: "chat", chat });
  }

  /**
   * Envia o recibo de leitura de verdade pro WhatsApp — sem isso, o
   * atendente lia a mensagem no painel mas o ✓✓ no celular de quem mandou
   * nunca ficava azul. Best-effort: nunca afeta o markRead local, que já
   * zera o contador de qualquer forma.
   */
  private async sendReadReceipt(jid: string, unreadCount: number): Promise<void> {
    if (!this.sock || this.status !== "connected") return;
    const incoming = this.store.getMessages(jid, unreadCount);
    const keys = resolveReadReceiptKeys(jid, incoming, this.rawMessages);
    if (keys.length === 0) return;
    try {
      await this.sock.readMessages(keys);
    } catch {
      /* best-effort */
    }
  }

  /** Marca uma conversa como não lida (sem esperar mensagem nova de verdade). */
  markChatUnread(jid: string): WaChat | undefined {
    const chat = this.store.markUnread(jid);
    if (chat) this.emit({ type: "chat", chat });
    return chat;
  }

  /** Silencia/fixa/arquiva uma conversa — independente do `notify` da conta. */
  setChatFlags(
    jid: string,
    patch: { muted?: boolean; pinned?: boolean; archived?: boolean },
  ): WaChat | undefined {
    const chat = this.store.setChatFlags(jid, patch);
    if (chat) this.emit({ type: "chat", chat });
    return chat;
  }

  /**
   * Define (ou remove, com `name: ""`) um nome customizado pra conversa —
   * sobrepõe o nome do WhatsApp até ser removido. Ao remover, recalcula o
   * nome "normal" (contato salvo → pushName do último recebido → fallback).
   */
  setCustomName(jid: string, name: string): WaChat | undefined {
    const fallback =
      this.store.contactName(jid) ||
      this.store.getChat(jid)?.name ||
      this.lastResortName(jid);
    const chat = this.store.setChatCustomName(jid, name, fallback);
    if (chat) this.emit({ type: "chat", chat });
    return chat;
  }

  /** Apaga a conversa e seu histórico do cache local — não apaga no WhatsApp. */
  deleteChat(jid: string): void {
    this.store.deleteChat(jid);
    this.emit({ type: "chat-deleted", chatId: jid });
  }

  /** Avisa o outro lado que estamos digitando/gravando/pausados. Best-effort. */
  async sendPresence(jidInput: string, presence: WaPresenceValue): Promise<void> {
    if (!this.sock || this.status !== "connected") return;
    try {
      await this.sock.sendPresenceUpdate(presence, normalizeJid(jidInput));
    } catch {
      /* não crítico — ignora falha de rede pontual */
    }
  }

  /** Encerra a sessão e apaga credenciais + cache (força novo QR). */
  async logout(): Promise<void> {
    this.closedByUser = true;
    try {
      await this.sock?.logout();
    } catch {
      /* pode falhar se já offline */
    }
    try {
      this.sock?.end(undefined);
    } catch {
      /* ignora */
    }
    this.sock = null;
    this.store.clear();
    try {
      fs.rmSync(this.dir, { recursive: true, force: true });
      fs.mkdirSync(this.dir, { recursive: true });
    } catch {
      /* ignora */
    }
    this.setStatus("disconnected");
  }

  /** Resposta automática — respeitando cooldown e só em conversas individuais. */
  private async maybeAutoReply(jid: string): Promise<void> {
    if (!this.config.autoReply || !this.config.autoReplyText) return;
    if (jid.endsWith("@g.us")) return;
    const now = Date.now();
    if (now - (this.autoRepliedAt.get(jid) ?? 0) < AUTO_REPLY_COOLDOWN_MS) return;
    this.autoRepliedAt.set(jid, now);
    try {
      await this.send(jid, this.config.autoReplyText);
    } catch {
      /* offline/erro — ignora */
    }
  }

  /**
   * Avisa o Next.js (fire-and-forget) que uma mensagem ao vivo chegou, pra
   * ele decidir se inicia um fluxo automático nesta conversa. Best-effort:
   * sem WPP_FLOW_WEBHOOK_URL/SECRET configurados, ou se o Next.js estiver
   * fora, não trava nem afeta o recebimento normal de mensagens.
   */
  private async notifyFlowWebhook(jid: string): Promise<void> {
    if (!env.flowWebhookUrl || !env.flowWebhookSecret) return;
    try {
      await fetch(env.flowWebhookUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-wpp-flow-secret": env.flowWebhookSecret,
        },
        body: JSON.stringify({ account: this.id, jid }),
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      /* best-effort — nunca trava o recebimento de mensagens */
    }
  }

  private async throttle(): Promise<void> {
    const now = Date.now();
    const base = Math.max(0, this.lastSendAt + SEND_MIN_DELAY_MS - now);
    const wait = base + Math.floor(Math.random() * SEND_JITTER_MS);
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    this.lastSendAt = Date.now();
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Resolve as WAMessageKey das mensagens recebidas (não-nossas) de uma lista,
 * para enviar como recibo de leitura de verdade ao WhatsApp
 * (`sock.readMessages`). Prioriza o cache de mensagens brutas (`rawMessages`,
 * tem o `participant` correto em grupos); sem cache (ex.: gateway
 * reiniciou), reconstrói uma chave mínima — correta em conversas
 * individuais, sub-especificada em grupos.
 */
export function resolveReadReceiptKeys(
  jid: string,
  messages: WaMessage[],
  rawMessages: Map<string, WAMessage>,
): WAMessageKey[] {
  return messages
    .filter((m) => !m.fromMe)
    .map(
      (m) => rawMessages.get(m.id)?.key ?? { remoteJid: jid, id: m.id, fromMe: false },
    );
}

/** Roda `fn`; em falha, relança com uma mensagem que identifica a etapa. */
async function step<T>(fn: () => Promise<T>, label: string): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    throw new Error(`${label}: ${(err as Error).message}`);
  }
}

/**
 * Garante que `promise` não fique pendurada para sempre — rejeita após `ms`
 * se ela nunca resolver nem rejeitar sozinha (ex.: chamada de rede sem timeout
 * próprio). Sem isso, uma promise presa deixaria `starting` travado em `true`
 * e a sessão nunca mais aceitaria uma nova tentativa de conexão.
 */
function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} (timeout de ${ms}ms)`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/** Converte number | Long | string do protobuf para number seguro. */
function toNum(value: unknown): number {
  if (value == null) return 0;
  if (typeof value === "number") return value;
  if (typeof value === "object" && typeof (value as { toNumber?: () => number }).toNumber === "function") {
    return (value as { toNumber: () => number }).toNumber();
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function jidToNumber(jid: string): string {
  const user = jid.split("@")[0] ?? jid;
  return user.split(":")[0] ?? user;
}

function normalizeJid(input: string): string {
  if (input.includes("@")) return input;
  const digits = input.replace(/\D/g, "");
  return `${digits}@s.whatsapp.net`;
}

function placeholderFor(type: WaMessageType): string {
  switch (type) {
    case "image":
      return "📷 Imagem";
    case "video":
      return "🎬 Vídeo";
    case "audio":
      return "🎙️ Áudio";
    case "document":
      return "📄 Documento";
    case "sticker":
      return "🩷 Figurinha";
    case "location":
      return "📍 Localização";
    case "contact":
      return "👤 Contato";
    default:
      return "Mensagem";
  }
}

/**
 * Preview de link já embutido pelo WhatsApp de quem enviou (o cliente de
 * origem — app/Web — é quem buscou a URL e anexou título/descrição/
 * miniatura na própria mensagem). Só extrai o que já veio pronto — não
 * fazemos nenhuma busca de rede aqui.
 */
function extractLinkPreview(ext: {
  matchedText?: string | null;
  title?: string | null;
  description?: string | null;
  jpegThumbnail?: Uint8Array | null;
}): WaLinkPreview | undefined {
  if (!ext.matchedText) return undefined;
  return {
    url: ext.matchedText,
    title: ext.title ?? undefined,
    description: ext.description ?? undefined,
    thumbnail: ext.jpegThumbnail
      ? `data:image/jpeg;base64,${Buffer.from(ext.jpegThumbnail).toString("base64")}`
      : undefined,
  };
}

function extractContent(msg: WAMessage): {
  text: string;
  type: WaMessageType;
  mimetype?: string;
  fileName?: string;
  linkPreview?: WaLinkPreview;
} {
  const m = msg.message;
  if (!m) return { text: "", type: "other" };

  const inner =
    m.ephemeralMessage?.message ??
    m.viewOnceMessage?.message ??
    m.viewOnceMessageV2?.message ??
    m.viewOnceMessageV2Extension?.message;
  if (inner) return extractContent({ ...msg, message: inner });

  if (m.conversation) return { text: m.conversation, type: "text" };
  if (m.extendedTextMessage?.text) {
    return {
      text: m.extendedTextMessage.text,
      type: "text",
      linkPreview: extractLinkPreview(m.extendedTextMessage),
    };
  }
  if (m.imageMessage)
    return {
      text: m.imageMessage.caption ?? "",
      type: "image",
      mimetype: m.imageMessage.mimetype ?? undefined,
    };
  if (m.videoMessage)
    return {
      text: m.videoMessage.caption ?? "",
      type: "video",
      mimetype: m.videoMessage.mimetype ?? undefined,
    };
  if (m.audioMessage)
    return {
      text: "",
      type: "audio",
      mimetype: m.audioMessage.mimetype ?? undefined,
    };
  if (m.documentMessage)
    return {
      text: m.documentMessage.fileName ?? "",
      type: "document",
      mimetype: m.documentMessage.mimetype ?? undefined,
      fileName: m.documentMessage.fileName ?? undefined,
    };
  if (m.documentWithCaptionMessage?.message?.documentMessage) {
    const d = m.documentWithCaptionMessage.message.documentMessage;
    return {
      text: d.fileName ?? "",
      type: "document",
      mimetype: d.mimetype ?? undefined,
      fileName: d.fileName ?? undefined,
    };
  }
  if (m.stickerMessage)
    return {
      text: "",
      type: "sticker",
      mimetype: m.stickerMessage.mimetype ?? undefined,
    };
  if (m.locationMessage) return { text: "", type: "location" };
  if (m.contactMessage || m.contactsArrayMessage)
    return { text: "", type: "contact" };
  return { text: "", type: "other" };
}

/**
 * Id/autor/proto da mensagem citada (resposta), se houver — o WhatsApp anexa
 * o `contextInfo` dentro do campo do tipo de conteúdo concreto (texto citando
 * usa `extendedTextMessage`, mídia citando usa o próprio campo de mídia etc.).
 */
function extractContextInfo(msg: WAMessage):
  | { stanzaId?: string; participant?: string; quotedMessage?: unknown }
  | undefined {
  const m = msg.message;
  if (!m) return undefined;

  const inner =
    m.ephemeralMessage?.message ??
    m.viewOnceMessage?.message ??
    m.viewOnceMessageV2?.message ??
    m.viewOnceMessageV2Extension?.message;
  if (inner) return extractContextInfo({ ...msg, message: inner });

  const ctx =
    m.extendedTextMessage?.contextInfo ??
    m.imageMessage?.contextInfo ??
    m.videoMessage?.contextInfo ??
    m.audioMessage?.contextInfo ??
    m.documentMessage?.contextInfo ??
    m.stickerMessage?.contextInfo ??
    m.documentWithCaptionMessage?.message?.documentMessage?.contextInfo;
  if (!ctx?.stanzaId) return undefined;
  return {
    stanzaId: ctx.stanzaId ?? undefined,
    participant: ctx.participant ?? undefined,
    quotedMessage: ctx.quotedMessage ?? undefined,
  };
}

function mediaKind(mimetype: string): WaMessageType {
  const m = (mimetype || "").toLowerCase();
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("video/")) return "video";
  if (m.startsWith("audio/")) return "audio";
  return "document";
}

function defaultMime(type: WaMessageType): string {
  switch (type) {
    case "image":
      return "image/jpeg";
    case "video":
      return "video/mp4";
    case "audio":
      return "audio/ogg";
    case "sticker":
      return "image/webp";
    default:
      return "application/octet-stream";
  }
}
