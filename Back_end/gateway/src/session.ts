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
  type BaileysEventMap,
  type ConnectionState,
  type MiscMessageGenerationOptions,
  type WAMessage,
  type WAMessageKey,
  type WASocket,
  type WAVersion,
} from "@whiskeysockets/baileys";
import type { Boom } from "@hapi/boom";
import { transcodeToOggOpus } from "./audio";
import { env } from "./env";
import { baileysLogger, logger } from "./logger";
import { SentMessageCache, type MessageContent } from "./sent-cache";
import { SessionStore } from "./store";
import { SyncClient } from "./sync-client";
import {
  SESSION_ERROR_CODES,
  type SessionConfig,
  type SessionError,
  type SessionEvent,
  type SessionState,
  type SessionStatus,
  type WaChat,
  type WaContact,
  type WaLinkPreview,
  type WaMessage,
  type WaMessageSender,
  type WaMessageType,
  type WaPresenceValue,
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
// Checagem da versão do WhatsApp Web. `fetchLatestBaileysVersion()` NUNCA
// rejeita: em falha de rede devolve `{ isLatest: false }` com a versão embutida
// no pacote. Por isso o retry é guiado por `isLatest`, não por exceção — e o
// timeout existe só para o caso de a chamada ficar pendurada.
const VERSION_FETCH_ATTEMPTS = 2;
const VERSION_FETCH_RETRY_MS = 800;
const VERSION_FETCH_TIMEOUT_MS = 6000;
// Uma tentativa de conexão que não vira QR, "conectado" nem erro dentro desta
// janela é declarada travada: vira `error` (QR_GENERATION_TIMEOUT) em vez de
// deixar o painel girando "Conectando…" para sempre.
const CONNECT_WATCHDOG_MS = 45_000;
// Quanto o POST /reset espera por um desfecho (QR, conectado ou erro) antes de
// responder com erro controlado. Menor que o watchdog para a rota HTTP nunca
// ficar pendurada esperando o watchdog agir.
const RESET_WAIT_MS = 40_000;
// Após parear pelo QR o WhatsApp encerra o socket pedindo restart (515). Isso é
// esperado: reconecta na hora e não conta como tentativa falha.
const RESTART_REQUIRED_DELAY_MS = 250;
// Cache de foto de perfil — evita bater no WhatsApp a cada render da lista.
const AVATAR_TTL_MS = 30 * 60 * 1000;

// `proto.Message.ProtocolMessage.Type` e `WebMessageInfo.StubType` do WAProto
// em número: o Baileys é mockado inteiro nos testes, então o enum não está
// disponível em tempo de teste.
const PROTOCOL_REVOKE = 0;
const PROTOCOL_MESSAGE_EDIT = 14;
/** Entregue antes de o WhatsApp conseguir decifrar — o conteúdo vem depois. */
const STUB_CIPHERTEXT = 2;
/** `WebMessageInfo.Status.ERROR`: o servidor recusou a mensagem enviada. */
const ACK_STATUS_ERROR = 0;

/** Envio recusado porque a conta está com o envio pausado (`sendPaused`). */
export class SendPausedError extends Error {
  constructor() {
    super("Envio pausado nesta conta.");
    this.name = "SendPausedError";
  }
}
/** Campos de `Message` que acompanham o conteúdo mas não são mensagem. */
const NON_CONTENT_FIELDS = new Set([
  "messageContextInfo",
  "senderKeyDistributionMessage",
  // Voto em enquete: atualiza a enquete (cifrado), não é mensagem nova. Sem
  // isto cada voto virava "Mensagem não suportada" e contava como do cliente.
  "pollUpdateMessage",
]);

/**
 * Códigos de desconexão que NÃO devem entrar em reconexão automática: repetir
 * não muda o resultado e só gera loop (e parece abuso pro WhatsApp). Cada um
 * vira `status: "error"` com `retryable: false` — sai disso só com reset
 * explícito ou nova ação do usuário.
 *
 * O 405 não está no enum `DisconnectReason` do Baileys: é o "Connection
 * Failure" que o WhatsApp devolve quando recusa o registro do dispositivo
 * ANTES de emitir o QR (ver issues 2370/2376 do Baileys).
 */
const WA_STATUS_405 = 405;
const FATAL_DISCONNECT_CODES: ReadonlyMap<number, SessionError> = new Map([
  [
    WA_STATUS_405,
    {
      code: SESSION_ERROR_CODES.connection405,
      message:
        "O WhatsApp recusou o registro do dispositivo antes da geração do QR.",
      retryable: false,
    },
  ],
  [
    DisconnectReason.loggedOut,
    {
      code: SESSION_ERROR_CODES.loggedOut,
      message:
        "Este número foi desconectado no celular. Resete a sessão para parear de novo.",
      retryable: false,
    },
  ],
  [
    DisconnectReason.forbidden,
    {
      code: SESSION_ERROR_CODES.forbidden,
      message: "O WhatsApp bloqueou o acesso deste número.",
      retryable: false,
    },
  ],
  [
    DisconnectReason.multideviceMismatch,
    {
      code: SESSION_ERROR_CODES.multideviceMismatch,
      message:
        "Incompatibilidade de multi-dispositivo. Resete a sessão para parear de novo.",
      retryable: false,
    },
  ],
]);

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
  private error: SessionError | undefined;
  private closedByUser = false;
  /**
   * Geração da sessão: incrementa a cada limpeza/nova tentativa. Todo callback
   * (evento do socket, timer) carrega a geração em que nasceu e é descartado se
   * ela não for mais a atual — é isso que impede um socket/timer velho de
   * mexer no estado de uma conexão nova.
   */
  private generation = 0;
  /** Start em andamento — chamadas concorrentes reaproveitam esta Promise. */
  private startPromise: Promise<SessionState> | null = null;
  /** Reset em andamento — garante um único fluxo de reset por sessão. */
  private resetPromise: Promise<SessionState> | null = null;
  /** Único timer de reconexão por sessão (nunca dois em paralelo). */
  private reconnectTimer: NodeJS.Timeout | null = null;
  /** Timer que declara travada uma tentativa que não vira QR/conectado/erro. */
  private watchdogTimer: NodeJS.Timeout | null = null;
  /** Desinscrição dos listeners do socket atual (evita callback órfão). */
  private socketDetachers: Array<() => void> = [];
  /** Tentativas automáticas seguidas sem sucesso (zera em conexão manual/bem-sucedida). */
  private reconnectAttempts = 0;
  private lastSendAt = 0;
  private config: SessionConfig;
  private readonly configFile: string;
  private autoRepliedAt = new Map<string, number>();
  private rawMessages = new Map<string, WAMessage>();
  /**
   * Conteúdo das mensagens que NÓS enviamos, para o pedido de reenvio do
   * WhatsApp (`getMessage`). Separado do cache acima de propósito: o
   * histórico que chega a cada reconexão empurra centenas de mensagens
   * recebidas por lá e expulsaria as enviadas antes de o destinatário voltar
   * a ficar online e pedir o reenvio. Persistido: sobrevive a restart.
   */
  private readonly sentMessages: SentMessageCache;
  private groupNames = new Map<string, string>();
  private groupNameFetching = new Set<string>();
  private avatarCache = new Map<string, { url: string | null; at: number }>();

  constructor(id: string, sessionsDir: string) {
    this.id = id;
    this.dir = path.join(sessionsDir, id);
    fs.mkdirSync(this.dir, { recursive: true });
    this.store = new SessionStore(this.dir, env.maxMessagesPerChat);
    this.sentMessages = new SentMessageCache(this.dir);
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
        sendPaused: parsed.sendPaused === true,
      };
    } catch {
      return { autoReply: false, notify: true, sendPaused: false };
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
      error: this.error,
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

  private setStatus(
    status: SessionStatus,
    extra?: { qr?: string; phone?: string; error?: SessionError },
  ): void {
    this.status = status;
    if (extra && "qr" in extra) this.qr = extra.qr;
    if (extra?.phone) this.phone = extra.phone;
    this.error = status === "error" ? extra?.error : undefined;
    if (status === "connected") this.qr = undefined;
    if (status === "disconnected" || status === "error") {
      this.qr = undefined;
      this.phone = undefined;
    }
    this.emit({ type: "status", state: this.state() });
  }

  /**
   * Para a sessão num erro definitivo: cancela timers, solta o socket e deixa o
   * motivo real visível na API. NÃO agenda nova tentativa — sair daqui exige
   * reset explícito (ou nova ação do usuário).
   */
  private fail(error: SessionError, context?: Record<string, unknown>): void {
    this.cleanupSessionRuntime({ reason: error.code });
    logger.error(
      { session: this.id, errorCode: error.code, ...context },
      "sessão parada por erro definitivo",
    );
    this.setStatus("error", { error });
  }

  /**
   * Resolve a versão do WhatsApp Web a anunciar no handshake.
   *
   * `fetchLatestBaileysVersion()` nunca rejeita: quando a rede falha ela devolve
   * `isLatest: false` com a versão embutida no pacote — que pode estar velha o
   * bastante para o WhatsApp recusar o registro. Por isso o retry olha
   * `isLatest`, e o resultado é logado (só a versão; nada de credencial).
   *
   * Fallback seguro: se nem isso responder, devolve `undefined` e o socket sobe
   * com o default do Baileys instalado — em vez de fixar uma versão antiga no
   * código, que envelheceria em silêncio.
   */
  private async resolveWaVersion(): Promise<{
    version: WAVersion | undefined;
    isLatest: boolean;
  }> {
    for (let attempt = 1; attempt <= VERSION_FETCH_ATTEMPTS; attempt++) {
      try {
        const resolved = await withTimeout(
          fetchLatestBaileysVersion(),
          VERSION_FETCH_TIMEOUT_MS,
          "checagem de versão sem resposta",
        );
        const isLatest = resolved.isLatest !== false;
        if (isLatest || attempt === VERSION_FETCH_ATTEMPTS) {
          return { version: resolved.version, isLatest };
        }
      } catch (err) {
        logger.warn(
          { session: this.id, attempt, err: (err as Error).message },
          "falha ao checar a versão do WhatsApp Web",
        );
        if (attempt === VERSION_FETCH_ATTEMPTS) {
          return { version: undefined, isLatest: false };
        }
      }
      await sleep(VERSION_FETCH_RETRY_MS);
    }
    return { version: undefined, isLatest: false };
  }

  /**
   * Inicia (ou retoma) a conexão. Idempotente: chamadas concorrentes (clique
   * duplo, retry automático, retomada no boot) reaproveitam a MESMA Promise —
   * nunca abrem um segundo socket para a mesma sessão. Consultar status/QR
   * (`state()`) nunca passa por aqui, então polling do painel não conecta nada.
   *
   * Lança em caso de falha ao preparar a conexão (disco, socket) — quem chama
   * (rota HTTP) propaga como erro real; nunca engolir aqui, senão a UI acha
   * que "clicar em conectar" não fez nada.
   *
   * `isRetry`: true quando chamado pelo próprio reconector automático (não zera
   * o contador de tentativas); false/omitido para chamadas manuais — sempre dá
   * um conjunto novo de tentativas.
   */
  async start(opts?: { isRetry?: boolean }): Promise<SessionState> {
    if (this.sock && this.status === "connected") return this.state();
    // Start em andamento: devolve a mesma Promise em vez de abrir outro socket.
    if (this.startPromise) return this.startPromise;
    if (!opts?.isRetry) this.reconnectAttempts = 0;

    const promise = this.openSocket();
    this.startPromise = promise;
    try {
      return await promise;
    } finally {
      if (this.startPromise === promise) this.startPromise = null;
    }
  }

  /** Abre exatamente um socket novo. Só chamado através de `start()`. */
  private async openSocket(): Promise<SessionState> {
    // Descarta socket/timers/listeners da tentativa anterior antes de subir a
    // nova — e invalida os callbacks dela (geração).
    this.cleanupSessionRuntime({ reason: "nova tentativa de conexão" });
    const generation = this.generation;
    this.closedByUser = false;
    this.setStatus("connecting");

    try {
      const { state, saveCreds } = await step(
        () => useMultiFileAuthState(this.dir),
        "falha ao ler credenciais salvas",
      );
      const { version, isLatest } = await this.resolveWaVersion();
      // Outro start pode ter assumido a sessão durante os awaits acima.
      if (generation !== this.generation) return this.state();

      logger.info(
        {
          session: this.id,
          waVersion: version ? version.join(".") : "default-baileys",
          isLatest,
          browser: "macOS/Desktop",
        },
        "abrindo socket do WhatsApp",
      );

      const sock = makeWASocket({
        // Sem versão resolvida, deixa o Baileys usar a dele (fallback seguro).
        ...(version ? { version } : {}),
        auth: state,
        // pino satisfaz a interface do Baileys; cast evita atrito de tipos.
        logger: baileysLogger as never,
        // `Browsers.appropriate("Desktop")` virava ["Ubuntu","Desktop",<release
        // do kernel>] no container — combinação que o WhatsApp recusa com 405
        // antes de emitir o QR. macOS/Desktop é o par estável.
        browser: Browsers.macOS("Desktop"),
        markOnlineOnConnect: false, // anti-ban + mantém notificações no celular
        syncFullHistory: env.syncFullHistory,
        generateHighQualityLinkPreview: false,
        // Sem isto o Baileys usa o default `async () => undefined`: quando o
        // aparelho de destino (ou o nosso celular) não decifra a mensagem e
        // pede reenvio, o pedido fica sem resposta — no painel ela aparece
        // enviada, no WhatsApp fica "Aguardando mensagem" ou nunca chega.
        getMessage: async (key) => this.getMessageForRetry(key),
      });
      this.sock = sock;
      this.attachSocketListeners(sock, generation, saveCreds);
      this.armWatchdog(generation);
    } catch (err) {
      const message = (err as Error).message;
      logger.error(
        { session: this.id, err: message },
        "falha ao iniciar sessão",
      );
      this.cleanupSessionRuntime({ reason: "falha ao iniciar" });
      this.setStatus("error", {
        error: {
          code: SESSION_ERROR_CODES.startFailed,
          message: `Não foi possível iniciar a conexão: ${message}`,
          retryable: true,
        },
      });
      // Propaga: a rota HTTP precisa devolver um erro real, senão a UI acha
      // que "conectar" não fez nada (o botão parecia travado após um logout).
      throw err;
    }
    return this.state();
  }

  /**
   * Registra os listeners do socket guardando como desfazer cada um. Todos
   * checam a geração: um socket antigo que ainda emita eventos não altera o
   * estado da sessão nova.
   */
  private attachSocketListeners(
    sock: WASocket,
    generation: number,
    saveCreds: () => Promise<void>,
  ): void {
    const bind = <T extends keyof BaileysEventMap>(
      event: T,
      handler: (arg: BaileysEventMap[T]) => void,
    ): void => {
      const guarded = (arg: BaileysEventMap[T]): void => {
        if (generation !== this.generation) return; // geração antiga — descarta
        handler(arg);
      };
      sock.ev.on(event, guarded);
      this.socketDetachers.push(() => sock.ev.off(event, guarded));
    };

    bind("creds.update", () => void saveCreds());
    bind("connection.update", (u) => this.onConnectionUpdate(generation, u));
    bind("messaging-history.set", (h) => {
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
    bind("messages.upsert", ({ messages, type }) => {
      if (type !== "notify" && type !== "append") return;
      for (const msg of messages) this.ingestMessage(msg, type === "notify");
    });
    bind("contacts.upsert", (contacts) => {
      for (const c of contacts) {
        this.syncContact({
          id: c.id,
          name: c.name ?? undefined,
          notify: c.notify ?? undefined,
        });
      }
    });
    bind("contacts.update", (contacts) => {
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
    bind("messages.update", (updates) => {
      for (const u of updates) this.handleMessageUpdate(u);
    });
    bind("messages.reaction", (reactions) => {
      for (const r of reactions) this.handleReactionEvent(r);
    });
    bind("presence.update", (u) => this.handlePresenceUpdate(u));
  }

  /**
   * Cancela e remove tudo que a tentativa atual deixou vivo: timers, listeners
   * e o socket. Incrementa a geração — o que estava agendado/pendurado deixa de
   * valer. NÃO apaga credenciais: isso só em reset explícito (`wipeCredentials`).
   */
  private cleanupSessionRuntime(options: {
    reason: string;
    wipeCredentials?: boolean;
  }): void {
    this.generation += 1;

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.watchdogTimer) {
      clearTimeout(this.watchdogTimer);
      this.watchdogTimer = null;
    }

    for (const detach of this.socketDetachers) {
      try {
        detach();
      } catch {
        /* listener já removido */
      }
    }
    this.socketDetachers = [];

    const sock = this.sock;
    this.sock = null;
    if (sock) {
      try {
        sock.end(undefined);
      } catch {
        /* socket já encerrado */
      }
    }

    if (options.wipeCredentials) {
      // Apaga SÓ o diretório desta sessão — nunca toca no de outra conta.
      this.store.clear();
      this.sentMessages.clear();
      try {
        fs.rmSync(this.dir, { recursive: true, force: true });
      } catch {
        /* ignora falha de disco */
      }
      fs.mkdirSync(this.dir, { recursive: true });
      // Config (nome exibido, resposta automática) sobrevive ao reset: ela não
      // é credencial, e perdê-la seria uma surpresa desagradável pro usuário.
      this.saveConfig();
    }

    logger.debug(
      { session: this.id, reason: options.reason, generation: this.generation },
      "runtime da sessão limpo",
    );
  }

  /**
   * Declara travada uma tentativa que não virou QR, conexão nem erro dentro da
   * janela — sem isso o painel fica em "Conectando…" para sempre.
   */
  private armWatchdog(generation: number): void {
    if (this.watchdogTimer) clearTimeout(this.watchdogTimer);
    this.watchdogTimer = setTimeout(() => {
      this.watchdogTimer = null;
      if (generation !== this.generation) return;
      if (this.status !== "connecting") return;
      this.fail(
        {
          code: SESSION_ERROR_CODES.qrTimeout,
          message: "O gateway não recebeu o QR dentro do tempo esperado.",
          retryable: true,
        },
        { timeoutMs: CONNECT_WATCHDOG_MS },
      );
    }, CONNECT_WATCHDOG_MS);
  }

  private onConnectionUpdate(
    generation: number,
    update: Partial<ConnectionState>,
  ): void {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      // QR na mão: a tentativa não está travada (o watchdog não se aplica mais).
      if (this.watchdogTimer) {
        clearTimeout(this.watchdogTimer);
        this.watchdogTimer = null;
      }
      this.setStatus("qr_ready", { qr });
      this.emit({ type: "qr", qr });
    }

    if (connection === "open") {
      const jid = this.sock?.user?.id ?? "";
      this.reconnectAttempts = 0;
      if (this.reconnectTimer) {
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
      }
      if (this.watchdogTimer) {
        clearTimeout(this.watchdogTimer);
        this.watchdogTimer = null;
      }
      this.setStatus("connected", {
        phone: jid ? jidToNumber(jid) : undefined,
      });
      logger.info({ session: this.id, phone: this.phone }, "sessão conectada");
      this.reconcileToSync();
      return;
    }

    if (connection !== "close") return;

    const statusCode = (lastDisconnect?.error as Boom | undefined)?.output
      ?.statusCode;

    if (this.closedByUser) {
      this.cleanupSessionRuntime({ reason: "encerrada pelo usuário" });
      this.setStatus("disconnected");
      logger.warn({ session: this.id }, "sessão encerrada");
      return;
    }

    // Erros definitivos (405 à frente): parar aqui, com o motivo visível.
    const fatal =
      statusCode === undefined
        ? undefined
        : FATAL_DISCONNECT_CODES.get(statusCode);
    if (fatal) {
      this.fail(fatal, { statusCode });
      return;
    }

    // 515 é o restart que o WhatsApp pede logo após o pareamento: reconecta na
    // hora e não gasta tentativa.
    if (statusCode === DisconnectReason.restartRequired) {
      logger.info(
        { session: this.id },
        "restart pedido pelo WhatsApp — reconectando",
      );
      this.scheduleReconnect(generation, RESTART_REQUIRED_DELAY_MS);
      return;
    }

    this.reconnectAttempts += 1;
    if (this.reconnectAttempts > MAX_AUTO_RECONNECT_ATTEMPTS) {
      // Rede/servidor não estabiliza — parar de martelar sozinho. O painel
      // mostra o erro e o usuário decide quando tentar de novo.
      this.fail(
        {
          code: SESSION_ERROR_CODES.reconnectExhausted,
          message:
            "A conexão caiu várias vezes seguidas e o gateway parou de tentar sozinho.",
          retryable: true,
        },
        { attempts: this.reconnectAttempts, statusCode },
      );
      return;
    }

    const delay = Math.min(
      RECONNECT_DELAY_MS * 2 ** (this.reconnectAttempts - 1),
      RECONNECT_BACKOFF_MAX_MS,
    );
    logger.warn(
      {
        session: this.id,
        statusCode,
        attempt: this.reconnectAttempts,
        delayMs: delay,
      },
      "conexão caiu — reconectando",
    );
    this.setStatus("connecting");
    this.scheduleReconnect(generation, delay);
  }

  /**
   * Agenda a próxima tentativa. Um único timer por sessão: o anterior é sempre
   * cancelado, então nunca há dois ciclos de reconexão em paralelo.
   */
  private scheduleReconnect(generation: number, delayMs: number): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    // O watchdog vale por tentativa: a próxima arma o dela ao abrir o socket.
    // Sem isto, um backoff longo virava QR_GENERATION_TIMEOUT antes da hora.
    if (this.watchdogTimer) {
      clearTimeout(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (generation !== this.generation) return; // reset/limpeza aconteceu
      void this.start({ isRetry: true }).catch(() => {
        /* já virou status de erro em openSocket */
      });
    }, delayMs);
  }

  /**
   * Reset explícito: apaga as credenciais SÓ desta sessão e sobe exatamente um
   * socket novo, esperando um desfecho (QR, conectado ou erro) — a rota HTTP
   * nunca fica pendurada. Idempotente: chamadas concorrentes compartilham o
   * mesmo fluxo.
   */
  async reset(): Promise<SessionState> {
    if (this.resetPromise) return this.resetPromise;
    const promise = this.runReset();
    this.resetPromise = promise;
    try {
      return await promise;
    } finally {
      if (this.resetPromise === promise) this.resetPromise = null;
    }
  }

  private async runReset(): Promise<SessionState> {
    logger.warn({ session: this.id }, "reset da sessão solicitado");
    this.closedByUser = true;
    this.reconnectAttempts = 0;
    // Cancela timers, solta listeners, encerra o socket e apaga as credenciais
    // desta conta (e só dela) — nesta ordem.
    this.cleanupSessionRuntime({ reason: "reset", wipeCredentials: true });
    this.setStatus("resetting");

    const outcome = this.waitForOutcome(RESET_WAIT_MS);
    try {
      await this.start();
    } catch {
      outcome.cancel();
      return this.state(); // openSocket já registrou o erro no estado
    }
    return outcome.promise;
  }

  /**
   * Espera a sessão chegar a um desfecho: QR disponível, conectada ou erro. No
   * timeout, marca `QR_GENERATION_TIMEOUT` — nunca deixa quem chamou esperando
   * para sempre.
   */
  private waitForOutcome(timeoutMs: number): {
    promise: Promise<SessionState>;
    cancel: () => void;
  } {
    let settle: (() => void) | undefined;
    const promise = new Promise<SessionState>((resolve) => {
      const finish = (): void => {
        settle?.();
        resolve(this.state());
      };
      const onEvent = (event: SessionEvent): void => {
        if (event.type !== "status") return;
        const { status } = event.state;
        if (
          status === "qr_ready" ||
          status === "connected" ||
          status === "error"
        ) {
          finish();
        }
      };
      const timer = setTimeout(() => {
        this.fail(
          {
            code: SESSION_ERROR_CODES.qrTimeout,
            message: "O gateway não recebeu o QR dentro do tempo esperado.",
            retryable: true,
          },
          { timeoutMs },
        );
        finish();
      }, timeoutMs);
      settle = () => {
        clearTimeout(timer);
        this.emitter.off("event", onEvent);
        settle = undefined;
      };
      this.emitter.on("event", onEvent);
    });
    return { promise, cancel: () => settle?.() };
  }

  /** Solta socket, timers e listeners no desligamento do processo. */
  shutdown(): void {
    this.closedByUser = true;
    this.cleanupSessionRuntime({ reason: "shutdown" });
    // Sem isto, o que foi enviado no último segundo antes do deploy não
    // chegava ao disco e o reenvio dessas mensagens ficava sem resposta.
    this.sentMessages.flush();
  }

  private ingestChatMeta(chat: {
    id?: string | null;
    name?: string | null;
    unreadCount?: number | null;
    conversationTimestamp?: unknown;
  }): void {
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

    // Reação entregue como envelope de mensagem comum (acontece no backfill de
    // `messaging-history.set` e às vezes em `messages.upsert`) — caminho
    // DISTINTO do evento dedicado `messages.reaction` (handleReactionEvent,
    // usado só pra reação ao vivo). `extractContent` não tem case pra
    // `reactionMessage` (não devia — reação não é um tipo de mensagem, é uma
    // atualização de uma mensagem existente); sem este desvio, o envelope
    // caía no fallback `{ text: "", type: "other" }` e virava uma linha nova
    // e permanente em WaMessage, exibida como "Mensagem não suportada" (e às
    // vezes reabrindo uma conversa do inbox já fechada). Root cause do bug de
    // reação relatado — nunca criar mensagem aqui, só atualizar a reação da
    // mensagem alvo, igual ao evento ao vivo.
    if (msg.message?.reactionMessage) {
      this.ingestReactionEnvelope(jid, msg);
      return;
    }

    // Apagar para todos e edição chegam como `protocolMessage` no mesmo
    // `messages.upsert` (e no histórico). Não são mensagem nova: sem este
    // desvio viravam uma linha "Mensagem não suportada" — que ainda contava
    // como mensagem do cliente e reabria conversa encerrada no atendimento —
    // e a mensagem original seguia intacta na tela.
    const content = unwrapContent(msg.message);
    if (content?.protocolMessage) {
      this.ingestProtocolMessage(jid, msg, content.protocolMessage, live);
      return;
    }
    if (!hasDisplayableContent(msg, content)) {
      // Envelope sem nada para mostrar (evento de grupo, distribuição de
      // chave, chamada perdida…): mesma família do fantasma acima.
      logger.debug(
        { session: this.id, jid, messageId: msg.key?.id, live },
        "envelope sem conteúdo exibível ignorado",
      );
      return;
    }

    // Placeholder: o WhatsApp entregou e a decifragem falhou (Bad MAC, sessão
    // ausente…). O Baileys deixa o motivo em `messageStubParameters`. Sem este
    // registro a falha era invisível (o log do Baileys fica desligado). Não
    // leva número, id nem conteúdo, só o tipo de endereço.
    const undecrypted = !content && msg.messageStubType === STUB_CIPHERTEXT;
    if (undecrypted) {
      logger.warn(
        {
          session: this.id,
          motivo: decryptFailureReason(msg.messageStubParameters),
          endereco: addressKind(jid),
          fromMe: Boolean(msg.key?.fromMe),
          live,
        },
        "mensagem chegou sem decifrar",
      );
    }

    const fromMe = Boolean(msg.key?.fromMe);
    const id =
      msg.key?.id ?? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const timestamp =
      toNum(msg.messageTimestamp) || Math.floor(Date.now() / 1000);
    const {
      text,
      type,
      mimetype,
      fileName,
      linkPreview,
      latitude,
      longitude,
      locationName,
      locationAddress,
      contactName,
      contactPhone,
      contactCount,
    } = extractContent(msg);
    const pushName = msg.pushName ?? undefined;
    const ctx = extractContextInfo(msg);
    const quotedMeta = ctx?.stanzaId
      ? this.buildQuotedMeta(
          jid,
          ctx.stanzaId,
          ctx.quotedMessage,
          ctx.participant,
        )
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
      latitude,
      longitude,
      locationName,
      locationAddress,
      contactName,
      contactPhone,
      contactCount,
      ...quotedMeta,
    };
    // Cacheia toda mensagem (não só mídia) — necessário para citar/encaminhar/
    // reagir depois, que exigem o proto bruto original.
    this.cacheRaw(id, msg);
    const isNew = this.store.addMessage(waMsg);
    if (!isNew) {
      // Mesma mensagem, agora decifrada: o WhatsApp entregou antes um
      // placeholder com este id. Sem a troca, ela ficava "Mensagem não
      // suportada" para sempre. Não conta de novo como não lida nem dispara
      // automação — o placeholder já contou.
      const resolved = this.store.replacePlaceholder(waMsg);
      if (resolved) {
        logger.debug(
          { session: this.id, jid, messageId: id, type, live },
          "placeholder substituído pela mensagem decifrada",
        );
        this.publishMessageUpdate(resolved, live);
        // O placeholder não disparou automação (não dá para responder ao que
        // não se leu); a versão decifrada dispara agora.
        if (live && !resolved.fromMe) this.triggerAutomations(jid);
        return;
      }
      // Reentrega do WhatsApp (reconexão, backfill sobreposto) — o
      // `@@unique([chatRowId, waMessageId])`/dedupe do store já barrou, isto é
      // só visibilidade pra confirmar que não virou duplicata visível.
      logger.debug(
        { session: this.id, jid, messageId: id, live },
        "mensagem duplicada ignorada (já existia no store)",
      );
      return;
    }
    logger.debug(
      { session: this.id, jid, messageId: id, type, fromMe, live },
      "mensagem recebida",
    );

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
      unread:
        live && !fromMe ? (existing?.unread ?? 0) + 1 : (existing?.unread ?? 0),
    };
    const stored = this.store.upsertChat(chat);

    if (live) {
      this.emit({ type: "message", message: waMsg });
      this.emit({ type: "chat", chat: stored });
      // Mensagem que chegou sem decifrar não dispara resposta automática nem
      // fluxo: quando a versão decifrada chegar (mesmo id), ela dispara.
      if (!fromMe && !undecrypted) this.triggerAutomations(jid);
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

  /** Aplica apagar para todos / edição; os demais tipos não são mensagem. */
  private ingestProtocolMessage(
    jid: string,
    msg: WAMessage,
    protocol: ProtocolContent,
    live: boolean,
  ): void {
    const targetId = protocol.key?.id;
    if (!targetId) return;
    let updated: WaMessage | undefined;
    if (protocol.type === PROTOCOL_REVOKE) {
      updated = this.store.markDeleted(jid, targetId);
    } else if (
      protocol.type === PROTOCOL_MESSAGE_EDIT &&
      protocol.editedMessage
    ) {
      const { text } = extractContent({
        ...msg,
        message: protocol.editedMessage,
      } as WAMessage);
      const editedAt =
        Math.floor(toNum(protocol.timestampMs) / 1000) ||
        toNum(msg.messageTimestamp) ||
        Math.floor(Date.now() / 1000);
      updated = this.store.editMessage(jid, targetId, text, editedAt);
    } else {
      return;
    }
    if (!updated) {
      // Alvo fora do cache (mais antigo que o limite por conversa).
      logger.debug(
        { session: this.id, jid, targetMessageId: targetId, live },
        "mensagem alvo de apagar/editar não encontrada no store",
      );
      return;
    }
    this.publishMessageUpdate(updated, live);
  }

  /**
   * Publica a mudança de uma mensagem já conhecida: ao vivo vai pro SSE (que
   * também alimenta o Postgres); histórico vai direto pro sync. Se ela é a
   * última da conversa, a prévia da lista acompanha.
   */
  private publishMessageUpdate(updated: WaMessage, live: boolean): void {
    if (live) this.emit({ type: "message", message: updated });
    else this.syncClient.enqueueMessage(updated);

    const chat = this.store.getChat(updated.chatId);
    const last = this.store.getMessages(updated.chatId, 1)[0];
    if (!chat || last?.id !== updated.id) return;
    const stored = this.store.upsertChat({
      ...chat,
      lastText: updated.deleted
        ? "🚫 Mensagem apagada"
        : updated.text || placeholderFor(updated.type),
    });
    if (live) this.emit({ type: "chat", chat: stored });
    else this.syncClient.enqueueChat(stored);
  }

  /** Status de entrega/leitura (✓✓) de uma mensagem que já enviamos. */
  private handleMessageUpdate(u: {
    key: { remoteJid?: string | null; id?: string | null };
    update: Partial<WAMessage>;
  }): void {
    const jid = u.key.remoteJid;
    const id = u.key.id;
    const status = (u.update as { status?: number }).status;
    if (!jid || !id || status === undefined) return;
    if (status === ACK_STATUS_ERROR) {
      // O servidor do WhatsApp recusou a mensagem enviada: no painel ela
      // aparece como não entregue; aqui fica o código do motivo.
      const reason = (u.update as { messageStubParameters?: unknown[] })
        .messageStubParameters?.[0];
      logger.warn(
        { session: this.id, messageId: id, reason },
        "WhatsApp recusou a mensagem enviada",
      );
    }
    let updated = this.store.updateMessageStatus(jid, id, status);
    if (!updated) {
      // O recibo pode voltar por outro endereço do mesmo contato (`@lid` ×
      // número) do que o usado no envio. Antes ele era descartado em
      // silêncio e o ✓ do painel nunca avançava.
      updated = this.store.updateSentMessageStatusById(id, status);
      if (updated) {
        logger.info(
          {
            session: this.id,
            enderecoDoRecibo: addressKind(jid),
            enderecoDoEnvio: addressKind(updated.chatId),
            status,
          },
          "recibo casado pelo id (endereço diferente do envio)",
        );
      }
    }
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
    const participant =
      r.reaction.key?.participant || (fromMe ? "__me__" : jid);
    const emoji = r.reaction.text ?? "";
    this.applyReaction(jid, id, participant, fromMe, emoji, "live_event");
  }

  /**
   * Mesma reação, vinda como envelope de mensagem (`msg.message.reactionMessage`)
   * em vez do evento `messages.reaction` dedicado — ver comentário em
   * `ingestMessage`. Aqui quem "enviou a mensagem" é quem reagiu: `msg.key`
   * descreve o autor da reação, e `reactionMessage.key` aponta pra mensagem
   * alvo (que já deveria existir no store, ingerida antes dela).
   */
  private ingestReactionEnvelope(jid: string, msg: WAMessage): void {
    const reaction = msg.message?.reactionMessage;
    const targetId = reaction?.key?.id;
    if (!targetId) return;
    const fromMe = Boolean(msg.key?.fromMe);
    const participant = msg.key?.participant || (fromMe ? "__me__" : jid);
    const emoji = reaction?.text ?? "";
    this.applyReaction(
      jid,
      targetId,
      participant,
      fromMe,
      emoji,
      "history_envelope",
    );
  }

  private applyReaction(
    jid: string,
    targetMessageId: string,
    participant: string,
    fromMe: boolean,
    emoji: string,
    source: "live_event" | "history_envelope",
  ): void {
    const updated = this.store.setReaction(
      jid,
      targetMessageId,
      participant,
      fromMe,
      emoji,
    );
    if (updated) {
      logger.info(
        {
          jid,
          targetMessageId,
          participant,
          fromMe,
          hasEmoji: Boolean(emoji),
          source,
        },
        emoji ? "reação recebida" : "reação removida",
      );
      this.emit({ type: "message", message: updated });
    } else {
      // Mensagem alvo ainda não chegou/foi evictada do store — reação
      // descartada silenciosamente (mesmo comportamento de antes desta
      // mudança, só agora logado pra dar pra investigar se virar frequente).
      logger.debug(
        { jid, targetMessageId, source },
        "mensagem alvo da reação não encontrada no store",
      );
    }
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

  /** Envia uma mensagem de texto. Lança se a sessão não estiver conectada.
   *  `sender` identifica quem/o que está mandando (atendente, resposta
   *  automática, fluxo) — ausente = sem autoria marcada (chamador antigo). */
  async send(
    jidInput: string,
    text: string,
    quotedId?: string,
    sender?: WaMessageSender,
  ): Promise<WaMessage> {
    if (!this.sock || this.status !== "connected") {
      throw new Error("Sessão não conectada");
    }
    const jid = normalizeJid(jidInput);
    const { raw: quotedRaw, meta: quotedMeta } = this.resolveOutgoingQuote(
      jid,
      quotedId,
    );
    await this.throttle();
    const sent = await this.sendViaSocket(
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
      ...senderFields(sender),
    };
    if (sent) this.cacheRaw(waMsg.id, sent);
    this.store.addMessage(waMsg);

    const existing = this.store.getChat(jid);
    const chat: WaChat = {
      id: jid,
      name:
        existing?.name ||
        this.store.contactName(jid) ||
        this.lastResortName(jid),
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
    if (
      this.groupNames.has(jid) ||
      this.groupNameFetching.has(jid) ||
      !this.sock
    ) {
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
   * Único caminho de envio de mensagem: envia e guarda o conteúdo gerado
   * para um eventual pedido de reenvio (`getMessageForRetry`). Com o envio
   * pausado nesta conta, recusa aqui — nenhum caminho de saída escapa.
   * Reenvio pedido pelo WhatsApp de mensagem JÁ enviada não passa por aqui
   * (é protocolo do Baileys) e continua funcionando.
   */
  private async sendViaSocket(
    jid: string,
    content: AnyMessageContent,
    options?: MiscMessageGenerationOptions,
  ): Promise<WAMessage | undefined> {
    if (this.config.sendPaused) throw new SendPausedError();
    if (!this.sock) throw new Error("Sessão não conectada");
    const sent = await this.sock.sendMessage(jid, content, options);
    const id = sent?.key?.id;
    if (id && sent.message) this.sentMessages.set(id, sent.message);
    return sent;
  }

  /**
   * `getMessage` do Baileys: o conteúdo de uma mensagem nossa que o WhatsApp
   * pediu para reenviar. O cache bruto entra como reserva — é o que resolve
   * também o voto de enquete, que pede a mensagem da enquete original.
   * Pedido sem resposta (mensagem mais antiga que o limite do cache) fica
   * registrado no log.
   */
  async getMessageForRetry(
    key: WAMessageKey,
  ): Promise<MessageContent | undefined> {
    const id = key.id;
    if (!id) return undefined;
    const content =
      this.sentMessages.get(id) ?? this.rawMessages.get(id)?.message;
    if (content) {
      logger.info(
        { session: this.id, messageId: id },
        "WhatsApp pediu reenvio — conteúdo devolvido ao Baileys",
      );
      return content;
    }
    logger.warn(
      { session: this.id, messageId: id },
      "WhatsApp pediu reenvio de mensagem que não está mais em cache",
    );
    return undefined;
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
    | {
        quotedId: string;
        quotedText: string;
        quotedFromMe: boolean;
        quotedType: WaMessageType;
      }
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
      return {
        quotedId: stanzaId,
        quotedText: text || placeholderFor(type),
        quotedFromMe,
        quotedType: type,
      };
    }
    return undefined;
  }

  /** Resolve o que precisamos para enviar `quoted` ao Baileys + exibir a citação. */
  private resolveOutgoingQuote(
    jid: string,
    quotedId?: string,
  ): {
    raw?: WAMessage;
    meta?: {
      quotedId: string;
      quotedText: string;
      quotedFromMe: boolean;
      quotedType: WaMessageType;
    };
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
    try {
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
      logger.debug(
        { session: this.id, messageId: id, type, bytes: buffer.length },
        "mídia baixada sob demanda",
      );
      return { buffer, mimetype: mimetype || defaultMime(type), fileName };
    } catch (err) {
      // Mídia expirada/evictada do CDN do WhatsApp (comum bastante tempo
      // depois do recebimento, ou depois de um restart do gateway que perdeu
      // a chave de decriptação em memória) — mesmo contrato de "mensagem não
      // está mais em cache" (null), só que agora com o motivo nos logs em vez
      // de deixar a exceção estourar pra rota HTTP sem contexto nenhum.
      logger.warn(
        {
          session: this.id,
          messageId: id,
          err: err instanceof Error ? err.message : String(err),
        },
        "falha ao baixar mídia sob demanda",
      );
      return null;
    }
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

    const sent = await this.sendViaSocket(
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
        existing?.name ||
        this.store.contactName(jid) ||
        this.lastResortName(jid),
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

    const sent = await this.sendViaSocket(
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
    const sent = await this.sendViaSocket(toJid, { forward: raw });

    const {
      text,
      type,
      mimetype,
      fileName,
      latitude,
      longitude,
      locationName,
      locationAddress,
      contactName,
      contactPhone,
      contactCount,
    } = extractContent(raw);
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
      latitude,
      longitude,
      locationName,
      locationAddress,
      contactName,
      contactPhone,
      contactCount,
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
      await this.sendViaSocket(jid, { delete: key });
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
    await this.sendViaSocket(jid, { react: { text: emoji, key } });
    const updated = this.store.setReaction(jid, id, "__me__", true, emoji);
    if (!updated) throw new Error("Mensagem não encontrada.");
    this.emit({ type: "message", message: updated });
    return updated;
  }

  /** Verifica se um número está no WhatsApp e devolve o JID canônico. */
  async checkNumber(
    number: string,
  ): Promise<{ exists: boolean; jid?: string }> {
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
  private async sendReadReceipt(
    jid: string,
    unreadCount: number,
  ): Promise<void> {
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
  async sendPresence(
    jidInput: string,
    presence: WaPresenceValue,
  ): Promise<void> {
    if (!this.sock || this.status !== "connected") return;
    try {
      await this.sock.sendPresenceUpdate(presence, normalizeJid(jidInput));
    } catch {
      /* não crítico — ignora falha de rede pontual */
    }
  }

  /**
   * Encerra a sessão e apaga credenciais + cache (força novo QR). Diferente do
   * reset, não sobe socket novo: fica desconectada até alguém mandar conectar.
   */
  async logout(): Promise<void> {
    this.closedByUser = true;
    this.reconnectAttempts = 0;
    try {
      await this.sock?.logout();
    } catch {
      /* pode falhar se já offline */
    }
    // Cancela timers/listeners ANTES de apagar as credenciais — sem isso um
    // timer de reconexão pendente subia um socket logo depois do logout.
    this.cleanupSessionRuntime({ reason: "logout", wipeCredentials: true });
    this.setStatus("disconnected");
  }

  /** Resposta automática — respeitando cooldown e só em conversas individuais. */
  /** Resposta automática + aviso de fluxo de uma mensagem recebida ao vivo. */
  private triggerAutomations(jid: string): void {
    void this.maybeAutoReply(jid);
    void this.notifyFlowWebhook(jid);
  }

  private async maybeAutoReply(jid: string): Promise<void> {
    if (!this.config.autoReply || !this.config.autoReplyText) return;
    // Pausada: nem tenta nem consome o intervalo de 6h — ao despausar, a
    // próxima mensagem do cliente é que dispara (nada sai acumulado).
    if (this.config.sendPaused) return;
    if (jid.endsWith("@g.us")) return;
    const now = Date.now();
    if (now - (this.autoRepliedAt.get(jid) ?? 0) < AUTO_REPLY_COOLDOWN_MS)
      return;
    this.autoRepliedAt.set(jid, now);
    try {
      await this.send(jid, this.config.autoReplyText, undefined, {
        type: "auto_reply",
      });
    } catch (err) {
      logger.debug(
        {
          session: this.id,
          jid,
          err: err instanceof Error ? err.message : String(err),
        },
        "falha ao enviar resposta automática",
      );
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
    } catch (err) {
      // best-effort — nunca trava o recebimento de mensagens, só loga pra dar
      // pra investigar "automação não disparou" sem virar um black box.
      logger.debug(
        {
          session: this.id,
          jid,
          err: err instanceof Error ? err.message : String(err),
        },
        "falha ao notificar webhook de fluxo",
      );
    }
  }

  private async throttle(): Promise<void> {
    // Conta pausada falha na hora (sem esperar o intervalo anti-ban nem
    // marcar `lastSendAt`); `sendViaSocket` repete a checagem como garantia.
    if (this.config.sendPaused) throw new SendPausedError();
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
 * Campos de autoria a mesclar num `WaMessage` de saída — `sender` ausente
 * (chamador antigo, ou mensagem sem autoria marcada) vira os 4 campos
 * `undefined`, nunca lança.
 */
export function senderFields(sender?: WaMessageSender): {
  senderUserId?: string;
  senderName?: string;
  senderType?: WaMessageSender["type"];
  automationId?: string;
} {
  return {
    senderUserId: sender?.userId,
    senderName: sender?.userName,
    senderType: sender?.type,
    automationId: sender?.automationId,
  };
}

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
      (m) =>
        rawMessages.get(m.id)?.key ?? {
          remoteJid: jid,
          id: m.id,
          fromMe: false,
        },
    );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  label: string,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${label} (timeout de ${ms}ms)`)),
      ms,
    );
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
  if (
    typeof value === "object" &&
    typeof (value as { toNumber?: () => number }).toNumber === "function"
  ) {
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

/**
 * Rótulo de prévia (lista de conversas) para mensagens sem texto. Espelha
 * `mediaLabel` em `src/lib/whatsapp/ui.ts` do site — o gateway é
 * intencionalmente standalone (sem pacote compartilhado, ver descrição em
 * package.json: "Reutilizável em outros projetos"), então os dois mapas
 * precisam ser mantidos em sincronia manualmente ao adicionar um tipo novo.
 */
/** Tipo de endereço para log — nunca o número. */
function addressKind(jid: string): "lid" | "numero" | "grupo" | "outro" {
  if (jid.endsWith("@lid")) return "lid";
  if (jid.endsWith("@s.whatsapp.net")) return "numero";
  if (jid.endsWith("@g.us")) return "grupo";
  return "outro";
}

/** Motivo da falha de decifragem (ex.: "Bad MAC"), sem sequências de dígitos. */
function decryptFailureReason(params: unknown): string {
  const first = Array.isArray(params) ? params[0] : undefined;
  return typeof first === "string" && first
    ? first.replace(/\d{6,}/g, "<num>").slice(0, 80)
    : "desconhecido";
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
    case "other":
      return "Mensagem não suportada";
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

/**
 * Nome (`FN:`) e telefone (`TEL...:`) de um vCard (RFC 6350) de contato
 * compartilhado — só os dois campos que a UI mostra, não um parser completo.
 */
function parseVcard(vcard: string): { name?: string; phone?: string } {
  let name: string | undefined;
  let phone: string | undefined;
  for (const line of vcard.split(/\r?\n/)) {
    if (!name && /^FN:/i.test(line)) {
      name = line.slice(3).trim() || undefined;
    }
    if (!phone && /^TEL[;:]/i.test(line)) {
      const idx = line.indexOf(":");
      if (idx !== -1) phone = line.slice(idx + 1).trim() || undefined;
    }
  }
  return { name, phone };
}

export function extractContent(msg: WAMessage): {
  text: string;
  type: WaMessageType;
  mimetype?: string;
  fileName?: string;
  linkPreview?: WaLinkPreview;
  latitude?: number;
  longitude?: number;
  locationName?: string;
  locationAddress?: string;
  contactName?: string;
  contactPhone?: string;
  contactCount?: number;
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
  // Vídeo-recado (vídeo redondo): mesma mídia de vídeo, outro campo.
  if (m.ptvMessage)
    return {
      text: m.ptvMessage.caption ?? "",
      type: "video",
      mimetype: m.ptvMessage.mimetype ?? undefined,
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
  if (m.locationMessage) {
    const loc = m.locationMessage;
    return {
      text: "",
      type: "location",
      latitude: loc.degreesLatitude ?? undefined,
      longitude: loc.degreesLongitude ?? undefined,
      locationName: loc.name ?? undefined,
      locationAddress: loc.address ?? undefined,
    };
  }
  if (m.contactMessage) {
    const c = m.contactMessage;
    const parsed = c.vcard ? parseVcard(c.vcard) : {};
    return {
      text: "",
      type: "contact",
      contactName: c.displayName ?? parsed.name,
      contactPhone: parsed.phone,
    };
  }
  if (m.contactsArrayMessage) {
    const arr = m.contactsArrayMessage;
    const first = arr.contacts?.[0];
    const parsed = first?.vcard ? parseVcard(first.vcard) : {};
    return {
      text: "",
      type: "contact",
      contactName: arr.displayName ?? first?.displayName ?? parsed.name,
      contactPhone: parsed.phone,
      contactCount: arr.contacts?.length,
    };
  }
  // Enquete e respostas a botão/lista viram texto legível. Como `other` sem
  // texto ficavam "Mensagem não suportada", sem resposta de ausência, e o
  // placeholder não era trocado quando chegavam decifradas.
  const poll =
    m.pollCreationMessage ?? m.pollCreationMessageV2 ?? m.pollCreationMessageV3;
  if (poll?.name) {
    const options = (poll.options ?? [])
      .map((o) => o.optionName)
      .filter(Boolean)
      .map((name) => `\n• ${name}`)
      .join("");
    return { text: `📊 Enquete: ${poll.name}${options}`, type: "text" };
  }
  const reply =
    m.buttonsResponseMessage?.selectedDisplayText ??
    m.templateButtonReplyMessage?.selectedDisplayText ??
    m.listResponseMessage?.title ??
    m.interactiveResponseMessage?.body?.text;
  if (reply) return { text: reply, type: "text" };
  return { text: "", type: "other" };
}

type ProtocolContent = NonNullable<MessageContent["protocolMessage"]>;

/**
 * Tira os envelopes que só embrulham o conteúdo (temporária, visualização
 * única, editada) — mesma lista do `normalizeMessageContent` do Baileys, que
 * não dá para importar aqui: os testes mockam o pacote inteiro.
 */
function unwrapContent(
  m: MessageContent | null | undefined,
): MessageContent | undefined {
  let content = m ?? undefined;
  for (let i = 0; i < 5 && content; i++) {
    const inner =
      content.ephemeralMessage?.message ??
      content.viewOnceMessage?.message ??
      content.viewOnceMessageV2?.message ??
      content.viewOnceMessageV2Extension?.message ??
      content.editedMessage?.message;
    if (!inner) break;
    content = inner;
  }
  return content;
}

/**
 * Há algo para mostrar? Sem conteúdo, só o placeholder de mensagem ainda não
 * decifrada vale (ele ganha o conteúdo depois); com conteúdo, precisa de ao
 * menos um campo além dos que só acompanham a mensagem.
 */
function hasDisplayableContent(
  msg: WAMessage,
  content: MessageContent | undefined,
): boolean {
  if (!content) return msg.messageStubType === STUB_CIPHERTEXT;
  return Object.entries(content).some(
    ([field, value]) => value != null && !NON_CONTENT_FIELDS.has(field),
  );
}

/**
 * Id/autor/proto da mensagem citada (resposta), se houver — o WhatsApp anexa
 * o `contextInfo` dentro do campo do tipo de conteúdo concreto (texto citando
 * usa `extendedTextMessage`, mídia citando usa o próprio campo de mídia etc.).
 */
function extractContextInfo(
  msg: WAMessage,
):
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
