/**
 * Contrato entre a máquina de estados (`account.ts`) e a biblioteca MTProto.
 * Só `gramjs-client.ts` conhece o GramJS; trocar de biblioteca (ex.: o fork
 * `teleproto`) é reescrever aquele arquivo, não o fluxo de login.
 */

import type { TgPrivateText } from "./private-message";
import type { TgErrorCode } from "./types";

export interface TgUser {
  id: string;
  name: string;
  username?: string;
}

export interface QrLoginHandlers {
  /** Novo token de login (o Telegram renova enquanto ninguém escaneia). */
  onQr(token: Buffer, expiresAtMs: number): void;
  /** Conta com senha de duas etapas: resolve com a senha digitada no painel. */
  password(): Promise<string>;
  /** A senha enviada estava errada; `password()` será chamado de novo. */
  onPasswordInvalid(): void;
}

export interface TgClientPort {
  connect(): Promise<void>;
  loginWithQr(handlers: QrLoginHandlers): Promise<TgUser>;
  getMe(): Promise<TgUser>;
  /** `auth.LogOut`: revoga a autorização no servidor do Telegram. */
  logOut(): Promise<void>;
  /** Sessão serializada (StringSession). Credencial: nunca logar. */
  saveSession(): string;
  /** Solta socket e timers. Também cancela um login em andamento. */
  destroy(): Promise<void>;
  /** Mensagens privadas novas (entrada e saída). Não inclui grupo, canal nem bot. */
  watchPrivateTexts(onMessage: (message: TgPrivateText) => void): void;
  /** Recorte curto ao conectar: no máximo 50 diálogos × 30 textos. */
  recentPrivateTexts(): Promise<TgPrivateText[]>;
  /** Envia texto a um usuário. `FLOOD_WAIT` sobe como `TgClientError`. */
  sendPrivateText(
    peerId: string,
    text: string,
  ): Promise<{ id: string; sentAt: number }>;
}

export type TgClientFactory = (session: string) => Promise<TgClientPort>;

export class TgClientError extends Error {
  constructor(
    readonly code: TgErrorCode,
    readonly retryAfterSeconds?: number,
  ) {
    super(code);
    this.name = "TgClientError";
  }
}

/** Códigos do Telegram que significam "esta sessão não vale mais". */
const REVOKED = new Set([
  "AUTH_KEY_UNREGISTERED",
  "AUTH_KEY_INVALID",
  "AUTH_KEY_DUPLICATED",
  "SESSION_REVOKED",
  "SESSION_EXPIRED",
  "USER_DEACTIVATED",
  "USER_DEACTIVATED_BAN",
]);

/**
 * Normaliza um erro qualquer (do GramJS ou de rede) para um código nosso. Lê
 * só o código e os segundos de espera — nunca a mensagem inteira, que pode
 * carregar dado do pedido.
 */
export function classifyTelegramError(err: unknown): TgClientError {
  if (err instanceof TgClientError) return err;
  const e = (err ?? {}) as {
    errorMessage?: unknown;
    seconds?: unknown;
    message?: unknown;
    code?: unknown;
  };
  const tgCode = typeof e.errorMessage === "string" ? e.errorMessage : "";
  if (REVOKED.has(tgCode)) return new TgClientError("AUTH_REVOKED");
  if (tgCode === "API_ID_INVALID" || tgCode === "API_ID_PUBLISHED_FLOOD") {
    return new TgClientError("API_CREDENTIALS_INVALID");
  }
  if (tgCode === "PASSWORD_HASH_INVALID") {
    return new TgClientError("PASSWORD_INVALID");
  }
  if (tgCode === "FLOOD" || tgCode.startsWith("FLOOD_WAIT")) {
    const seconds = Number(e.seconds);
    return new TgClientError(
      "FLOOD_WAIT",
      Number.isFinite(seconds) && seconds > 0 ? seconds : undefined,
    );
  }
  const message = typeof e.message === "string" ? e.message : "";
  const sysCode = typeof e.code === "string" ? e.code : "";
  if (
    /^(ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH)/.test(
      sysCode,
    ) ||
    /TIMEOUT|Not connected|Connection closed|disconnected/i.test(message)
  ) {
    return new TgClientError("NETWORK");
  }
  return new TgClientError("UNKNOWN");
}
