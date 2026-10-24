/**
 * POST /api/webhooks/telegram — updates do bot da LeadForge, direto do
 * Telegram (registrado com `scripts/telegram-webhook.ts`).
 *
 * Rota pública por decisão consciente: quem chama é o Telegram, sem sessão.
 * O guard é o segredo do webhook (`requireTelegramWebhookSecret`, header
 * `X-Telegram-Bot-Api-Secret-Token`). Todo o resto — tamanho, formato,
 * comando, vínculo e resposta — mora em `lib/telegram/webhook.ts`.
 *
 * Respostas: 503 sem segredo configurado; 401 segredo errado; 200 para tudo o
 * que veio do Telegram, inclusive o que é ignorado (o Telegram repete
 * qualquer não-2xx); 500 só em falha técnica, para a reentrega tentar de novo.
 *
 * Substitui o caminho legado do n8n (`/api/internal/notificacoes/telegram/
 * vincular`), que continua no ar até ser removido.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { logError, logWarn } from "@backend/lib/observability/logger";
import { normalizeBotUsername } from "@backend/lib/telegram/config";
import {
  handleTelegramUpdate,
  readBodyWithLimit,
  requireTelegramWebhookSecret,
} from "@backend/lib/telegram/webhook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function POST(req: NextRequest) {
  try {
    requireTelegramWebhookSecret(req);
  } catch (error) {
    return handleApiError(error);
  }

  const body = await readBodyWithLimit(req);
  if (body === null) {
    await logWarn({
      scope: "telegram",
      action: "webhook",
      message: "Update do Telegram acima do limite de tamanho; ignorado.",
    });
    return NextResponse.json({ ok: true });
  }

  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return NextResponse.json({ ok: true });
  }

  try {
    await handleTelegramUpdate(raw, {
      botUsername: normalizeBotUsername(process.env.TELEGRAM_BOT_USERNAME),
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    await logError({
      scope: "telegram",
      action: "webhook",
      message: "Falha técnica ao processar update do Telegram.",
      error,
    });
    return NextResponse.json(
      { ok: false, error: "Erro interno do servidor." },
      { status: 500 },
    );
  }
}
