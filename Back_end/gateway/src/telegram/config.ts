import "../env"; // carrega o .env local antes de ler as variáveis abaixo

/**
 * Configuração do módulo Telegram (conta via QR, MTProto). Opcional: sem as
 * quatro variáveis o módulo fica desligado e o gateway segue só com o
 * WhatsApp — o GramJS nem chega a ser carregado (ver `manager.ts`).
 *
 * Nunca lança: configuração errada desliga o Telegram e diz quais variáveis
 * faltam (nomes, nunca valores), em vez de derrubar as sessões do WhatsApp.
 */
export interface TelegramConfig {
  enabled: boolean;
  /** Variáveis ausentes ou inválidas (só nomes), quando desligado. */
  problems: string[];
  apiId: number;
  apiHash: string;
  /** Chave AES-256 (32 bytes) que cifra as sessões em repouso. */
  sessionKey: Buffer;
  allowedSessions: string[];
}

const SESSION_ID = /^[a-z0-9_-]{1,32}$/;

export function loadTelegramConfig(
  source: NodeJS.ProcessEnv = process.env,
): TelegramConfig {
  const problems: string[] = [];

  const apiId = Number(source.TELEGRAM_API_ID);
  if (!Number.isInteger(apiId) || apiId <= 0) problems.push("TELEGRAM_API_ID");

  const apiHash = (source.TELEGRAM_API_HASH ?? "").trim();
  if (!/^[a-f0-9]{32}$/i.test(apiHash)) problems.push("TELEGRAM_API_HASH");

  // `openssl rand -base64 32`. Exige exatamente 32 bytes: nada de derivar uma
  // chave fraca de uma frase qualquer.
  const sessionKey = Buffer.from((source.TG_SESSION_KEY ?? "").trim(), "base64");
  if (sessionKey.length !== 32) problems.push("TG_SESSION_KEY");

  const allowedSessions = (source.TG_ALLOWED_SESSIONS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (
    allowedSessions.length === 0 ||
    allowedSessions.some((id) => !SESSION_ID.test(id))
  ) {
    problems.push("TG_ALLOWED_SESSIONS");
  }

  return {
    enabled: problems.length === 0,
    problems,
    apiId,
    apiHash,
    sessionKey,
    allowedSessions: problems.length === 0 ? allowedSessions : [],
  };
}

/** Variáveis do módulo presentes (mesmo que inválidas): o dono tentou ligar. */
export function telegramConfigTouched(
  source: NodeJS.ProcessEnv = process.env,
): boolean {
  return [
    "TELEGRAM_API_ID",
    "TELEGRAM_API_HASH",
    "TG_SESSION_KEY",
    "TG_ALLOWED_SESSIONS",
  ].some((name) => Boolean(source[name]));
}
