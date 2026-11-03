/**
 * Conta do Telegram via QR (Feature-010). Espelho de
 * `Back_end/gateway/src/telegram/types.ts` — o gateway é um pacote à parte e
 * não compartilha import; mudou lá, mude aqui.
 *
 * Módulo puro: a tela importa daqui.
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
  /** Espaço dono da conta (uma conta por espaço). */
  id: string;
  status: TgStatus;
  qr?: string;
  qrExpiresAt?: number;
  me?: { id: string; name: string; username?: string };
  error?: TgAccountError;
  updatedAt: number;
}

export interface TgAccountList {
  /** `false`: faltam ao gateway as variáveis do Telegram (TELEGRAM_API_ID etc.). */
  enabled: boolean;
  sessions: TgAccountState[];
}

export interface TgLogoutResult {
  ok: boolean;
  hadSession: boolean;
  revoked: boolean;
}

const STATUS_LABEL: Record<
  TgStatus,
  { label: string; dot: string; text: string }
> = {
  disconnected: {
    label: "Desconectado",
    dot: "bg-navy-100/30",
    text: "text-navy-100/60",
  },
  connecting: {
    label: "Conectando…",
    dot: "bg-amber-400",
    text: "text-amber-300",
  },
  qr_ready: {
    label: "Aguardando leitura do QR",
    dot: "bg-sky-400",
    text: "text-sky-300",
  },
  password_needed: {
    label: "Senha de duas etapas",
    dot: "bg-sky-400",
    text: "text-sky-300",
  },
  connected: {
    label: "Conectado",
    dot: "bg-emerald-400",
    text: "text-emerald-300",
  },
  error: { label: "Erro", dot: "bg-red-400", text: "text-red-300" },
};

export function tgStatusInfo(status: TgStatus) {
  return STATUS_LABEL[status];
}

/** Mensagem do erro com a espera pedida pelo Telegram, quando houver. */
export function tgErrorText(error: TgAccountError): string {
  if (error.code === "FLOOD_WAIT" && error.retryAfterSeconds) {
    const minutes = Math.ceil(error.retryAfterSeconds / 60);
    return `${error.message} Aguarde cerca de ${minutes} min.`;
  }
  return error.message;
}
