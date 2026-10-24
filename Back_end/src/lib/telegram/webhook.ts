/**
 * Webhook nativo do Telegram — o bot da LeadForge fala direto com o app,
 * sem n8n no caminho.
 *
 * Fluxo de um update:
 *   1. guard: `X-Telegram-Bot-Api-Secret-Token` == `TELEGRAM_WEBHOOK_SECRET`
 *      (registrado no `setWebhook`). É o próprio Telegram que assina — o
 *      `chatId` que chega aqui não passa por intermediário;
 *   2. corpo com teto de tamanho, JSON, e o subconjunto validado pelo Zod;
 *   3. só chat PRIVADO e só `/vincular <código>` / `/start <código>`;
 *   4. `consumeTelegramLinkCode` — a MESMA regra, locks e rate limit de antes;
 *   5. resposta curta ao usuário pela Bot API.
 *
 * O que nunca acontece:
 * - resposta não-2xx por update que não entendemos: o Telegram REPETE o envio
 *   em qualquer não-2xx, e um update inválido repetido para sempre só gera
 *   ruído. Não suportado, malformado ou grande demais = 200 e ignora;
 * - vínculo a partir de grupo/canal: o chat do grupo receberia os avisos
 *   pessoais de alguém. Fora do privado, o bot fica calado;
 * - log de token, segredo, chatId, código ou texto da mensagem.
 *
 * Só uma falha TÉCNICA (banco fora do ar) responde 500 — aí, sim, a
 * reentrega do Telegram é o retry que queremos.
 */

import crypto from "node:crypto";
import type { NextRequest } from "next/server";
import { ServiceUnavailableError, UnauthorizedError } from "@backend/lib/api";
import { logWarn } from "@backend/lib/observability/logger";
import { isValidWebhookSecret } from "./config";
import { consumeTelegramLinkCode } from "./link";
import {
  sendTelegramMessage,
  type TelegramCallResult,
  type TelegramFetch,
} from "./bot-api";
import {
  LINK_REPLIES,
  parseLinkCommand,
  telegramUpdateSchema,
  type LinkReplyKey,
} from "./updates";

export const TELEGRAM_SECRET_HEADER = "x-telegram-bot-api-secret-token";

/** Um update de texto cabe com folga; acima disso não é o que tratamos. */
export const TELEGRAM_MAX_BODY_BYTES = 256 * 1024;

/** Comparação em tempo constante, sem vazar o tamanho do segredo. */
function timingSafeEqualUtf8(a: string, b: string): boolean {
  const digestA = crypto.createHash("sha256").update(a, "utf8").digest();
  const digestB = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

/**
 * Guard explícito da rota (público por decisão: quem chama é o Telegram).
 * Sem segredo configurado — ou com um que o Telegram recusaria no registro —
 * 503: desligado, não quebrado. Header ausente ou errado: 401 genérico.
 */
export function requireTelegramWebhookSecret(req: NextRequest): void {
  const expected = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  if (!expected || !isValidWebhookSecret(expected)) {
    throw new ServiceUnavailableError(
      "Webhook do Telegram desativado: TELEGRAM_WEBHOOK_SECRET não configurado.",
    );
  }
  const provided = req.headers.get(TELEGRAM_SECRET_HEADER);
  if (!provided || !timingSafeEqualUtf8(provided, expected)) {
    throw new UnauthorizedError();
  }
}

/**
 * Lê o corpo até `limit` bytes. Acima disso devolve `null` e para de ler —
 * pelo `content-length` declarado ou contando o que chega, para o caso de
 * corpo sem tamanho declarado.
 */
export async function readBodyWithLimit(
  req: Request,
  limit = TELEGRAM_MAX_BODY_BYTES,
): Promise<string | null> {
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > limit) return null;
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

// ---------------------------------------------------------------------------
// Updates já tratados. O `update_id` é sequencial e existe para isto: ignorar
// reentregas. Memória do processo, com teto — barra a reentrega imediata sem
// tocar o banco. Depois de um restart a memória some, e quem segura é o
// `consumeTelegramLinkCode`, idempotente para o mesmo chat (`replay`).
// ---------------------------------------------------------------------------

const RECENT_LIMIT = 2_000;
const recentUpdates = new Set<number>();

function rememberUpdate(updateId: number): void {
  recentUpdates.add(updateId);
  if (recentUpdates.size > RECENT_LIMIT) {
    const oldest = recentUpdates.values().next().value;
    if (oldest !== undefined) recentUpdates.delete(oldest);
  }
}

/** Esquece os updates vistos — simula um restart nos testes. */
export function resetTelegramUpdateMemory(): void {
  recentUpdates.clear();
}

export type TelegramWebhookOutcome =
  | "linked"
  | "replay"
  | "link_failed"
  | "help"
  | "duplicate"
  | "ignored";

export interface TelegramWebhookDeps {
  botUsername: string | null;
  /** Transporte da Bot API — injetado nos testes. */
  fetchImpl?: TelegramFetch;
}

export interface TelegramWebhookResult {
  outcome: TelegramWebhookOutcome;
  /** A resposta ao usuário saiu? `false` também quando não havia o que responder. */
  replied: boolean;
}

/**
 * Trata um update já autenticado. Lança só por falha técnica do vínculo
 * (banco) — e aí o update NÃO é marcado como visto, para a reentrega do
 * Telegram tentar de novo.
 */
export async function handleTelegramUpdate(
  raw: unknown,
  deps: TelegramWebhookDeps,
): Promise<TelegramWebhookResult> {
  const parsed = telegramUpdateSchema.safeParse(raw);
  if (!parsed.success) return { outcome: "ignored", replied: false };
  const update = parsed.data;

  if (recentUpdates.has(update.update_id)) {
    return { outcome: "duplicate", replied: false };
  }

  const message = update.message;
  const command =
    message?.text && message.chat.type === "private"
      ? parseLinkCommand(message.text, deps.botUsername)
      : null;
  if (!message || !command) {
    rememberUpdate(update.update_id);
    return { outcome: "ignored", replied: false };
  }

  const chatId = String(message.chat.id);
  let outcome: TelegramWebhookOutcome;
  let reply: LinkReplyKey;
  if (command.kind === "help") {
    outcome = "help";
    reply = "help";
  } else {
    const result = await consumeTelegramLinkCode(command.code, chatId);
    if (result.success) {
      outcome = result.replay ? "replay" : "linked";
      reply = result.replay ? "replay" : "linked";
    } else {
      outcome = "link_failed";
      reply = result.reason;
    }
  }
  rememberUpdate(update.update_id);

  const sent: TelegramCallResult<unknown> = await sendTelegramMessage(
    chatId,
    LINK_REPLIES[reply],
    { fetchImpl: deps.fetchImpl },
  );
  if (!sent.ok) {
    // O vínculo já está gravado; a resposta é secundária. Só o código do
    // erro da Bot API e o desfecho — nunca chat, código ou texto.
    await logWarn({
      scope: "telegram",
      action: "webhook-reply",
      message: "Resposta ao usuário no Telegram não saiu.",
      metadata: { outcome, errorCode: sent.errorCode ?? null },
    });
  }
  return { outcome, replied: sent.ok };
}
