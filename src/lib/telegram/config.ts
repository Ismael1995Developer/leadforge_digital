/**
 * Configuração pública do bot do Telegram — regras puras, sem `process.env`
 * aqui dentro (quem lê o env é o servidor e passa o valor). Pode ser
 * importado pelo navegador: nada daqui é segredo.
 *
 * O token (`TELEGRAM_BOT_TOKEN`) e o segredo do webhook
 * (`TELEGRAM_WEBHOOK_SECRET`) NUNCA passam por este módulo.
 */

/**
 * Usuário do bot como o Telegram exige: 5 a 32 caracteres, letras latinas,
 * números e `_`, terminando em "bot" (sem diferenciar maiúsculas). Aceita o
 * valor com ou sem `@` na frente. Inválido ou ausente = `null`: a tela cai no
 * texto genérico em vez de montar um link para um bot que não existe.
 */
export function normalizeBotUsername(
  raw: string | null | undefined,
): string | null {
  const value = raw?.trim().replace(/^@/, "") ?? "";
  if (!/^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(value)) return null;
  if (!/bot$/i.test(value)) return null;
  return value;
}

/**
 * Link que abre a conversa com o bot. Com código, usa o deep link
 * (`?start=`): o Telegram entrega `/start <código>` ao bot assim que a pessoa
 * toca em "Iniciar" — sem digitar nada.
 */
export function telegramBotLink(username: string, code?: string): string {
  const base = `https://t.me/${username}`;
  return code ? `${base}?start=${encodeURIComponent(code)}` : base;
}

/**
 * Formato aceito pelo `secret_token` do `setWebhook`: 1 a 256 caracteres,
 * só `A-Z`, `a-z`, `0-9`, `_` e `-`. Um segredo fora disso o Telegram recusa
 * no registro — e o webhook nunca receberia nada.
 */
export function isValidWebhookSecret(secret: string): boolean {
  return /^[A-Za-z0-9_-]{1,256}$/.test(secret);
}
