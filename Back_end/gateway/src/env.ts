import fs from "node:fs";
import path from "node:path";

/**
 * Carrega um `.env` local (dev) sem depender do pacote dotenv. Em produção as
 * variáveis vêm do docker-compose/`env_file`, então este arquivo não existe na
 * imagem (está no .dockerignore) e a função é um no-op.
 */
function loadDotEnv(): void {
  const file = path.resolve(process.cwd(), ".env");
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([\w.-]+)\s*=\s*(.*?)\s*$/);
    if (!match) continue;
    const key = match[1];
    if (!key || process.env[key] !== undefined) continue;
    let value = match[2] ?? "";
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

loadDotEnv();

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Variável de ambiente obrigatória ausente: ${name}`);
  return value;
}

export const env = {
  port: Number(process.env.PORT ?? 8080),
  token: required("WPP_GATEWAY_TOKEN"),
  sessionsDir: path.resolve(process.env.WPP_SESSIONS_DIR ?? "./sessions"),
  allowedSessions: (
    process.env.WPP_ALLOWED_SESSIONS ?? "marketing,solar,myfamily,particular"
  )
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  logLevel: process.env.LOG_LEVEL ?? "info",
  baileysLogLevel: process.env.BAILEYS_LOG_LEVEL ?? "silent",
  /** Mensagens mantidas por conversa no cache local (o histórico completo vive no Postgres). */
  maxMessagesPerChat:
    Number(process.env.WPP_MAX_MESSAGES_PER_CHAT ?? 100) || 100,
  /**
   * Pede ao WhatsApp o histórico completo ao parear/retomar, em vez do
   * recorte recente. Aumenta bastante a carga do pareamento — ligue só quando
   * o objetivo for justamente puxar conversas antigas para o Postgres.
   */
  syncFullHistory: process.env.WPP_SYNC_FULL_HISTORY === "1",
  // Fluxos automáticos (opcional — sem isto, o gateway simplesmente não avisa
  // ninguém quando uma mensagem chega, e segue funcionando normalmente).
  flowWebhookUrl: process.env.WPP_FLOW_WEBHOOK_URL,
  flowWebhookSecret: process.env.WPP_FLOW_WEBHOOK_SECRET,
  // Sincronização durável no Postgres (opcional — sem isto, o gateway segue
  // funcionando só com o cache local em store.json, como sempre funcionou).
  syncWebhookUrl: process.env.WPP_SYNC_WEBHOOK_URL,
  syncWebhookSecret: process.env.WPP_SYNC_WEBHOOK_SECRET,
  // Gravação das mensagens da conta Telegram no Nest. Sem o par, o módulo
  // segue conectado e o WhatsApp não é afetado — só não persiste o chat.
  tgSyncWebhookUrl: process.env.TG_SYNC_WEBHOOK_URL,
  tgSyncWebhookSecret: process.env.TG_SYNC_WEBHOOK_SECRET,
} as const;
