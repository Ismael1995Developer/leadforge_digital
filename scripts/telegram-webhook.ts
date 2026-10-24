/**
 * Registro do webhook do bot da LeadForge no Telegram.
 *
 * Lê `TELEGRAM_BOT_TOKEN` e `TELEGRAM_WEBHOOK_SECRET` do ambiente — nunca
 * por argumento (argumento fica no histórico do shell) — e nunca os imprime.
 * O que sai na tela é só o estado do webhook (URL, fila, último erro).
 *
 * Modos:
 *   --info                      (padrão, SÓ LEITURA) estado atual do webhook
 *   --set <url> [--drop-pending] registra a URL com o segredo e
 *                               `allowed_updates: ["message"]`
 *   --delete                    remove o webhook (o bot para de receber)
 *
 * Uso (no servidor, onde o ambiente já tem as variáveis):
 *   npx tsx scripts/telegram-webhook.ts --info
 *   npx tsx scripts/telegram-webhook.ts --set https://leadforgedigital.com.br/api/webhooks/telegram
 * Local, carregando um arquivo de ambiente:
 *   npx tsx --env-file=.env scripts/telegram-webhook.ts --info
 */

import { pathToFileURL } from "url";
import { isValidWebhookSecret } from "@backend/lib/telegram/config";
import {
  deleteTelegramWebhook,
  getTelegramWebhookInfo,
  setTelegramWebhook,
  telegramBotToken,
} from "@backend/lib/telegram/bot-api";

const WEBHOOK_PATH = "/api/webhooks/telegram";

function fail(message: string): never {
  console.error(`✗ ${message}`);
  process.exit(1);
}

async function info(): Promise<void> {
  const res = await getTelegramWebhookInfo();
  if (!res.ok) fail(`getWebhookInfo falhou: ${res.error}`);
  const w = res.result;
  console.log(`URL registrada:   ${w.url || "(nenhuma)"}`);
  console.log(`Updates na fila:  ${w.pending_update_count}`);
  console.log(
    `Tipos aceitos:    ${(w.allowed_updates ?? []).join(", ") || "(padrão)"}`,
  );
  if (w.last_error_date) {
    const quando = new Date(w.last_error_date * 1000).toISOString();
    console.log(`Último erro:      ${quando} — ${w.last_error_message ?? ""}`);
  } else {
    console.log("Último erro:      nenhum");
  }
}

async function set(
  url: string | undefined,
  dropPending: boolean,
): Promise<void> {
  if (!url)
    fail("Informe a URL: --set https://<domínio>/api/webhooks/telegram");
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    fail("URL inválida.");
  }
  if (parsed.protocol !== "https:") fail("O Telegram só entrega em HTTPS.");
  if (parsed.pathname !== WEBHOOK_PATH) {
    fail(`O caminho do webhook é ${WEBHOOK_PATH}.`);
  }
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim() ?? "";
  if (!isValidWebhookSecret(secret)) {
    fail(
      "TELEGRAM_WEBHOOK_SECRET ausente ou inválido (1-256 caracteres: A-Z, a-z, 0-9, _ e -).",
    );
  }
  const res = await setTelegramWebhook(parsed.toString(), secret, {
    dropPendingUpdates: dropPending,
  });
  if (!res.ok) fail(`setWebhook falhou: ${res.error}`);
  console.log("✓ Webhook registrado.");
  await info();
}

async function remove(): Promise<void> {
  const res = await deleteTelegramWebhook();
  if (!res.ok) fail(`deleteWebhook falhou: ${res.error}`);
  console.log("✓ Webhook removido.");
}

export async function main(argv = process.argv.slice(2)): Promise<void> {
  if (!telegramBotToken()) fail("TELEGRAM_BOT_TOKEN não configurado.");
  if (argv.includes("--set")) {
    const url = argv[argv.indexOf("--set") + 1];
    await set(url, argv.includes("--drop-pending"));
  } else if (argv.includes("--delete")) {
    await remove();
  } else {
    await info();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
