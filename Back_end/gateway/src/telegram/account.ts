import { EventEmitter } from "node:events";
import { logger } from "../logger";
import {
  classifyTelegramError,
  TgClientError,
  type TgClientFactory,
  type TgClientPort,
  type TgUser,
} from "./client-port";
import {
  SessionUnreadableError,
  type TelegramSessionStore,
} from "./session-store";
import type { TgPrivateText } from "./private-message";
import type {
  TgAccountError,
  TgAccountState,
  TgErrorCode,
  TgEvent,
} from "./types";

/**
 * Conta do Telegram de um espaço: login por QR (com a senha de duas etapas
 * quando a conta tem), sessão cifrada no volume, retomada no boot,
 * revogação ao desconectar.
 *
 * Toda falha fica aqui dentro: nada lança para fora das rotas além dos erros
 * de pedido (`TenantMismatchError`, `NotWaitingPasswordError`), para o
 * processo do WhatsApp nunca cair por causa do Telegram.
 */

export class TenantMismatchError extends Error {
  constructor() {
    super("Conta do Telegram pertence a outro tenant.");
    this.name = "TenantMismatchError";
  }
}

export class NotWaitingPasswordError extends Error {
  constructor() {
    super("A conta não está esperando a senha de duas etapas.");
    this.name = "NotWaitingPasswordError";
  }
}

export interface TelegramTiming {
  /** Tempo máximo com o QR na tela sem ninguém escanear. */
  qrLoginMs: number;
  /** Tempo máximo esperando a senha de duas etapas. */
  passwordMs: number;
  /** Quanto `start`/`submitPassword` esperam um estado novo para responder. */
  settleMs: number;
  /** Conferência periódica de que a sessão ainda vale (revogada no celular). */
  healthCheckMs: number;
  retryBaseMs: number;
  retryMaxMs: number;
  /** Prazo do `auth.LogOut` ao desconectar. */
  logoutMs: number;
}

const DEFAULT_TIMING: TelegramTiming = {
  qrLoginMs: 3 * 60_000,
  passwordMs: 5 * 60_000,
  settleMs: 20_000,
  healthCheckMs: 10 * 60_000,
  retryBaseMs: 30_000,
  retryMaxMs: 10 * 60_000,
  logoutMs: 15_000,
};

const MESSAGES: Record<TgErrorCode, string> = {
  AUTH_REVOKED:
    "A sessão foi encerrada no Telegram (pelo celular ou pelo servidor). Conecte de novo.",
  FLOOD_WAIT: "O Telegram pediu para esperar antes de tentar de novo.",
  PASSWORD_INVALID: "Senha de duas etapas incorreta. Tente de novo.",
  QR_EXPIRED: "O QR code expirou sem leitura. Gere outro.",
  PASSWORD_TIMEOUT: "A senha não foi enviada a tempo. Comece de novo.",
  SESSION_UNREADABLE:
    "A sessão salva não pôde ser lida (a chave TG_SESSION_KEY mudou?). Desconecte e conecte de novo.",
  API_CREDENTIALS_INVALID:
    "O Telegram recusou TELEGRAM_API_ID/TELEGRAM_API_HASH do gateway. Confira em my.telegram.org.",
  NETWORK: "Sem conexão com o Telegram. Tente de novo em instantes.",
  UNKNOWN: "Falha inesperada no Telegram.",
};

const NOT_RETRYABLE = new Set<TgErrorCode>([
  "SESSION_UNREADABLE",
  "API_CREDENTIALS_INVALID",
]);

type SessionStorePort = Pick<
  TelegramSessionStore,
  "exists" | "boundTenant" | "read" | "write" | "wipe"
>;

export interface TelegramAccountDeps {
  store: SessionStorePort;
  createClient: TgClientFactory;
  timing?: Partial<TelegramTiming>;
  now?: () => number;
  /** Grava no Nest. Falha aqui não derruba a conta nem o WhatsApp. */
  onPrivateMessages?(input: {
    tenantId: string;
    accountId: string;
    messages: TgPrivateText[];
  }): Promise<void>;
  /** Logout ou sessão revogada: a fila local não pode mais ser entregue. */
  onSessionWiped?(): void;
}

export interface LogoutResult {
  /** Havia sessão autorizada (salva) para revogar. */
  hadSession: boolean;
  /** O Telegram confirmou o `auth.LogOut`. */
  revoked: boolean;
}

function accountError(err: unknown): TgAccountError {
  const e = classifyTelegramError(err);
  return {
    code: e.code,
    message: MESSAGES[e.code],
    retryable: !NOT_RETRYABLE.has(e.code),
    ...(e.retryAfterSeconds ? { retryAfterSeconds: e.retryAfterSeconds } : {}),
  };
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new TgClientError("NETWORK")), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

export class TelegramAccount {
  readonly emitter = new EventEmitter();
  private current: TgAccountState;
  private client: TgClientPort | null = null;
  /** Cada login/retomada ganha um número; callbacks de um anterior são ignorados. */
  private attempt = 0;
  /** Tenant do login em andamento (antes de haver sessão salva). */
  private loginTenant: string | null = null;
  private passwordWaiter: {
    resolve(password: string): void;
    reject(err: Error): void;
  } | null = null;
  private loginTimer: NodeJS.Timeout | null = null;
  private healthTimer: NodeJS.Timeout | null = null;
  private retryTimer: NodeJS.Timeout | null = null;
  private retryCount = 0;
  private chain: Promise<unknown> = Promise.resolve();
  private readonly timing: TelegramTiming;
  private readonly now: () => number;

  constructor(
    readonly id: string,
    private readonly deps: TelegramAccountDeps,
  ) {
    this.timing = { ...DEFAULT_TIMING, ...deps.timing };
    this.now = deps.now ?? Date.now;
    this.emitter.setMaxListeners(50);
    this.current = { id, status: "disconnected", updatedAt: this.now() };
  }

  state(): TgAccountState {
    return { ...this.current };
  }

  /** Tenant dono da conta agora: login em andamento ou sessão salva. */
  ownerTenant(): string | null {
    return this.loginTenant ?? this.deps.store.boundTenant();
  }

  /** Conta sem dono (desconectada, sem sessão) é visível para quem pede. */
  canAccess(tenantId: string): boolean {
    const owner = this.ownerTenant();
    return owner === null || owner === tenantId;
  }

  /**
   * Conecta: retoma a sessão salva ou abre o login por QR. Idempotente —
   * clicar de novo durante o login devolve o estado atual. Responde assim que
   * houver QR, pedido de senha, conexão ou erro.
   */
  start(tenantId: string): Promise<TgAccountState> {
    return this.serialize(async () => {
      this.assertTenant(tenantId);
      const { status } = this.current;
      if (
        status === "connected" ||
        status === "connecting" ||
        status === "qr_ready" ||
        status === "password_needed"
      ) {
        return this.state();
      }
      this.clearRetry();
      if (this.deps.store.exists()) {
        await this.resumeSaved();
        return this.state();
      }
      return this.beginQrLogin(tenantId);
    });
  }

  /** Retomada no boot do gateway (sessão já salva). Nunca lança. */
  resumeOnBoot(): Promise<void> {
    return this.serialize(async () => {
      if (this.deps.store.exists()) await this.resumeSaved();
    }).catch(() => undefined);
  }

  /** Entrega a senha de duas etapas ao login em andamento. Não guarda a senha. */
  submitPassword(tenantId: string, password: string): Promise<TgAccountState> {
    return this.serialize(async () => {
      this.assertTenant(tenantId);
      const waiter = this.passwordWaiter;
      if (this.current.status !== "password_needed" || !waiter) {
        throw new NotWaitingPasswordError();
      }
      this.passwordWaiter = null;
      this.clearLoginTimer();
      this.set({ status: "connecting", error: undefined });
      const settled = this.waitForSettle();
      waiter.resolve(password);
      await settled;
      return this.state();
    });
  }

  /**
   * Desconecta: revoga a autorização no Telegram (`auth.LogOut`), solta o
   * cliente e apaga a sessão do volume. Apaga mesmo se o Telegram não
   * confirmar — e diz isso no resultado, para a tela orientar a conferência
   * em Configurações → Dispositivos.
   */
  logout(tenantId: string): Promise<LogoutResult> {
    return this.serialize(async () => {
      this.assertTenant(tenantId);
      this.cancelInFlight();
      const hadSession = this.deps.store.exists();
      let client = this.client;
      this.client = null;
      let revoked = false;
      try {
        if (hadSession) {
          if (!client) {
            const owner = this.deps.store.boundTenant();
            if (owner) {
              client = await this.deps.createClient(
                this.deps.store.read(owner),
              );
              await withTimeout(client.connect(), this.timing.logoutMs);
            }
          }
          if (client) {
            await withTimeout(client.logOut(), this.timing.logoutMs);
            revoked = true;
          }
        }
      } catch (err) {
        logger.warn(
          { tgSession: this.id, code: classifyTelegramError(err).code },
          "telegram: logout sem confirmação do servidor",
        );
      } finally {
        if (client) await client.destroy();
        this.deps.store.wipe();
        this.deps.onSessionWiped?.();
      }
      this.set({
        status: "disconnected",
        me: undefined,
        qr: undefined,
        qrExpiresAt: undefined,
        error: undefined,
      });
      return { hadSession, revoked };
    });
  }

  /** SIGTERM: solta tudo sem apagar a sessão (volta no próximo boot). */
  shutdown(): void {
    const client = this.client;
    this.client = null;
    this.cancelInFlight();
    if (client) void client.destroy();
  }

  // ── login por QR ──────────────────────────────────────────────────────

  private async beginQrLogin(tenantId: string): Promise<TgAccountState> {
    const attempt = ++this.attempt;
    this.loginTenant = tenantId;
    this.set({
      status: "connecting",
      me: undefined,
      error: undefined,
      qr: undefined,
      qrExpiresAt: undefined,
    });
    let client: TgClientPort | null = null;
    try {
      client = await this.deps.createClient("");
      await client.connect();
    } catch (err) {
      if (client) await client.destroy();
      if (attempt === this.attempt) {
        this.loginTenant = null;
        this.fail(err);
      }
      return this.state();
    }
    this.client = client;
    this.loginTimer = setTimeout(
      () => this.expireLogin(attempt, "QR_EXPIRED"),
      this.timing.qrLoginMs,
    );
    const settled = this.waitForSettle();
    void this.runQrLogin(attempt, client, tenantId);
    await settled;
    return this.state();
  }

  private async runQrLogin(
    attempt: number,
    client: TgClientPort,
    tenantId: string,
  ): Promise<void> {
    try {
      const me = await client.loginWithQr({
        onQr: (token, expiresAtMs) => {
          if (attempt !== this.attempt) return;
          this.set({
            status: "qr_ready",
            qr: `tg://login?token=${token.toString("base64url")}`,
            qrExpiresAt: expiresAtMs,
            error: undefined,
          });
        },
        password: () => this.waitPassword(attempt),
        onPasswordInvalid: () => {
          if (attempt !== this.attempt) return;
          this.set({
            status: "password_needed",
            error: accountError(new TgClientError("PASSWORD_INVALID")),
          });
        },
      });
      if (attempt !== this.attempt) return;
      this.clearLoginTimer();
      this.deps.store.write(tenantId, client.saveSession());
      this.loginTenant = null;
      this.onConnected(me);
    } catch (err) {
      if (attempt !== this.attempt) return;
      this.clearLoginTimer();
      this.loginTenant = null;
      this.client = null;
      await client.destroy();
      this.fail(err);
    }
  }

  private waitPassword(attempt: number): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      if (attempt !== this.attempt) {
        reject(new TgClientError("UNKNOWN"));
        return;
      }
      this.passwordWaiter = { resolve, reject };
      if (this.current.status !== "password_needed") {
        this.set({
          status: "password_needed",
          qr: undefined,
          qrExpiresAt: undefined,
          error: undefined,
        });
      }
      this.clearLoginTimer();
      this.loginTimer = setTimeout(
        () => this.expireLogin(attempt, "PASSWORD_TIMEOUT"),
        this.timing.passwordMs,
      );
    });
  }

  /** QR sem leitura ou senha não enviada a tempo: encerra o login. */
  private expireLogin(attempt: number, code: TgErrorCode): void {
    if (attempt !== this.attempt) return;
    const client = this.client;
    this.client = null;
    this.cancelInFlight();
    if (client) void client.destroy();
    this.set({
      status: "disconnected",
      qr: undefined,
      qrExpiresAt: undefined,
      error: accountError(new TgClientError(code)),
    });
  }

  // ── sessão salva ──────────────────────────────────────────────────────

  private async resumeSaved(): Promise<void> {
    const attempt = ++this.attempt;
    let session: string;
    try {
      const owner = this.deps.store.boundTenant();
      if (!owner) throw new SessionUnreadableError();
      session = this.deps.store.read(owner);
    } catch {
      this.set({
        status: "error",
        error: accountError(new TgClientError("SESSION_UNREADABLE")),
      });
      return;
    }
    this.set({ status: "connecting", error: undefined });
    let client: TgClientPort | null = null;
    try {
      client = await this.deps.createClient(session);
      await client.connect();
      const me = await client.getMe();
      if (attempt !== this.attempt) {
        await client.destroy();
        return;
      }
      this.client = client;
      this.onConnected(me);
    } catch (err) {
      if (client) await client.destroy();
      if (attempt !== this.attempt) return;
      const e = classifyTelegramError(err);
      if (e.code === "AUTH_REVOKED") {
        this.revoked();
        return;
      }
      this.fail(e);
      this.scheduleRetry(e.retryAfterSeconds);
    }
  }

  private onConnected(me: TgUser): void {
    this.retryCount = 0;
    this.set({
      status: "connected",
      me,
      qr: undefined,
      qrExpiresAt: undefined,
      error: undefined,
    });
    this.scheduleHealthCheck();
    this.armInbox(this.client);
  }

  /** Escuta o chat e pede o histórico curto. Erro fica neste módulo. */
  private armInbox(client: TgClientPort | null): void {
    if (!client) return;
    const attempt = this.attempt;
    client.watchPrivateTexts((message) => {
      if (attempt !== this.attempt) return;
      this.deliver([message], "live");
    });
    void client
      .recentPrivateTexts()
      .then((messages) => {
        if (attempt !== this.attempt) return;
        for (let i = 0; i < messages.length; i += 50) {
          this.deliver(messages.slice(i, i + 50), "history");
        }
      })
      .catch((err: unknown) => {
        logger.warn(
          { tgSession: this.id, code: classifyTelegramError(err).code },
          "histórico do Telegram não carregou",
        );
      });
  }

  private deliver(messages: TgPrivateText[], kind: "live" | "history"): void {
    const tenantId = this.ownerTenant();
    const sink = this.deps.onPrivateMessages;
    if (!tenantId || !sink || messages.length === 0) return;
    const attempt = this.attempt;
    void sink({ tenantId, accountId: this.id, messages })
      .then(() => {
        if (attempt !== this.attempt) return;
        if (kind === "history") {
          this.emitter.emit("event", { type: "sync" } satisfies TgEvent);
          return;
        }
        for (const message of messages) {
          this.emitter.emit("event", {
            type: "message",
            peerId: message.peerId,
            messageId: message.id,
          } satisfies TgEvent);
        }
      })
      .catch(() => {
        logger.warn(
          { tgSession: this.id },
          "falha ao gravar mensagens do Telegram",
        );
      });
  }

  /** Texto para um usuário já conhecido. Só com a conta conectada. */
  async sendPrivateText(
    tenantId: string,
    peerId: string,
    text: string,
  ): Promise<{ id: string; sentAt: number }> {
    this.assertTenant(tenantId);
    const client = this.client;
    if (this.current.status !== "connected" || !client) {
      throw new TgClientError("NETWORK");
    }
    return client.sendPrivateText(peerId, text);
  }

  /** Sessão revogada (celular, servidor): apaga o que sobrou e avisa. */
  private revoked(): void {
    const client = this.client;
    this.client = null;
    this.cancelInFlight();
    if (client) void client.destroy();
    this.deps.store.wipe();
    this.deps.onSessionWiped?.();
    this.set({
      status: "disconnected",
      me: undefined,
      error: accountError(new TgClientError("AUTH_REVOKED")),
    });
  }

  private scheduleHealthCheck(): void {
    this.clearHealth();
    const attempt = this.attempt;
    this.healthTimer = setTimeout(() => {
      this.healthTimer = null;
      const client = this.client;
      if (attempt !== this.attempt || !client) return;
      // Com prazo: um getMe pendurado numa reconexão pararia a checagem de vez.
      withTimeout(client.getMe(), this.timing.logoutMs * 2).then(
        () => {
          if (attempt === this.attempt) this.scheduleHealthCheck();
        },
        (err: unknown) => {
          if (attempt !== this.attempt) return;
          if (classifyTelegramError(err).code === "AUTH_REVOKED") {
            this.revoked();
          } else {
            // Queda de rede: o GramJS reconecta sozinho; confere de novo depois.
            this.scheduleHealthCheck();
          }
        },
      );
    }, this.timing.healthCheckMs);
    this.healthTimer.unref?.();
  }

  private scheduleRetry(retryAfterSeconds?: number): void {
    this.clearRetry();
    const backoff = Math.min(
      this.timing.retryBaseMs * 2 ** this.retryCount,
      this.timing.retryMaxMs,
    );
    const delay = Math.max(backoff, (retryAfterSeconds ?? 0) * 1000);
    this.retryCount += 1;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.serialize(async () => {
        if (this.current.status === "error" && this.deps.store.exists()) {
          await this.resumeSaved();
        }
      }).catch(() => undefined);
    }, delay);
    this.retryTimer.unref?.();
  }

  // ── utilidades ────────────────────────────────────────────────────────

  private fail(err: unknown): void {
    const error = accountError(err);
    logger.warn({ tgSession: this.id, code: error.code }, "telegram: falha");
    this.set({ status: "error", qr: undefined, qrExpiresAt: undefined, error });
  }

  /** Invalida login/retomada em andamento e cancela os timers. */
  private cancelInFlight(): void {
    this.attempt += 1;
    this.loginTenant = null;
    this.clearLoginTimer();
    this.clearHealth();
    this.clearRetry();
    const waiter = this.passwordWaiter;
    this.passwordWaiter = null;
    waiter?.reject(new TgClientError("UNKNOWN"));
  }

  private assertTenant(tenantId: string): void {
    if (!this.canAccess(tenantId)) throw new TenantMismatchError();
  }

  /** Espera o estado sair de `connecting` (ou o prazo de resposta). */
  private waitForSettle(): Promise<void> {
    return new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.emitter.off("event", onEvent);
        resolve();
      };
      const onEvent = (event: TgEvent) => {
        if (event.type === "status" && event.state.status !== "connecting") {
          done();
        }
      };
      const timer = setTimeout(done, this.timing.settleMs);
      this.emitter.on("event", onEvent);
    });
  }

  private set(patch: Partial<Omit<TgAccountState, "id" | "updatedAt">>): void {
    const previous = this.current.status;
    const next: TgAccountState = {
      ...this.current,
      ...patch,
      updatedAt: this.now(),
    };
    for (const key of Object.keys(next) as (keyof TgAccountState)[]) {
      if (next[key] === undefined) delete next[key];
    }
    this.current = next;
    if (previous !== next.status) {
      logger.info(
        { tgSession: this.id, status: next.status },
        "telegram: estado",
      );
    }
    this.emitter.emit("event", {
      type: "status",
      state: this.state(),
    } satisfies TgEvent);
  }

  private serialize<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  private clearLoginTimer(): void {
    if (this.loginTimer) clearTimeout(this.loginTimer);
    this.loginTimer = null;
  }

  private clearHealth(): void {
    if (this.healthTimer) clearTimeout(this.healthTimer);
    this.healthTimer = null;
  }

  private clearRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }
}
