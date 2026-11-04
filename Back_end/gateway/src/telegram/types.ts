/**
 * Tipos do módulo Telegram (conta via QR). Espelhados no app em
 * `Back_end/src/lib/telegram/account/types.ts` — mudou aqui, mude lá.
 */

export type TgStatus =
  | "disconnected"
  | "connecting"
  | "qr_ready"
  | "password_needed"
  | "connected"
  | "error";

export type TgErrorCode =
  | "AUTH_REVOKED"
  | "FLOOD_WAIT"
  | "PASSWORD_INVALID"
  | "QR_EXPIRED"
  | "PASSWORD_TIMEOUT"
  | "SESSION_UNREADABLE"
  | "API_CREDENTIALS_INVALID"
  | "NETWORK"
  | "UNKNOWN";

export interface TgAccountError {
  code: TgErrorCode;
  message: string;
  retryable: boolean;
  retryAfterSeconds?: number;
}

export interface TgAccountState {
  id: string;
  status: TgStatus;
  /** `tg://login?token=…`, só em `qr_ready`. Renovado pelo Telegram (~30 s). */
  qr?: string;
  qrExpiresAt?: number;
  /** Conta conectada: só o que identifica a conta na tela, nunca o telefone. */
  me?: { id: string; name: string; username?: string };
  error?: TgAccountError;
  updatedAt: number;
}

export type TgEvent =
  | { type: "status"; state: TgAccountState }
  | { type: "message"; peerId: string; messageId: string }
  | { type: "sync" };
