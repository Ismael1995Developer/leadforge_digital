/**
 * POST /api/internal/notificacoes/telegram/vincular — o N8N chama isto
 * quando o bot da LeadForge recebe `/vincular <codigo>` de um chat (Fase 14).
 * Autenticação: header `X-N8N-Key` == `LEADFORGE_N8N_API_KEY`, mesmo guard
 * das rotas internas de publicação social (`lib/security/n8n-auth.ts`).
 *
 * Corpo: `{ code, chatId }`. NUNCA recebe/aceita `userId` — quem é o
 * destinatário é descoberto internamente a partir do hash do código
 * (`consumeTelegramLinkCode`, `lib/telegram/link.ts`).
 *
 * Resultado esperado/negócio (código errado/expirado/usado/limite de
 * tentativas do chat/chat já vinculado a outro usuário) NUNCA é logado como
 * erro técnico — é a `reason` tipada na resposta, pro N8N compor a mensagem
 * certa de volta pro usuário no bot. Só uma falha TÉCNICA de verdade (banco
 * fora do ar etc.) vira log técnico (scope `notificacoes`, action
 * `telegram-link`) — e mesmo esse log nunca inclui código/chatId (Fase 15).
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireN8nApiKey } from "@backend/lib/security/n8n-auth";
import { handleApiError } from "@backend/lib/api";
import { logError } from "@backend/lib/observability/logger";
import {
  consumeTelegramLinkCode,
  type TelegramLinkFailureReason,
} from "@backend/lib/telegram/link";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const bodySchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "Código deve ter 6 dígitos."),
  chatId: z
    .string()
    .trim()
    .regex(/^-?\d+$/, "chatId inválido."),
});

const STATUS_BY_REASON: Record<TelegramLinkFailureReason, number> = {
  invalid: 400,
  expired: 400,
  used: 409,
  rate_limited: 429,
  chat_already_linked: 409,
};

export async function POST(req: NextRequest) {
  try {
    requireN8nApiKey(req);
  } catch (error) {
    // requireN8nApiKey lança UnauthorizedError/ServiceUnavailableError —
    // ambos já no formato { error } esperado; não é um caso de "falha
    // técnica" desta feature, é a fronteira de autenticação de sempre.
    return handleApiError(error);
  }

  const rawBody = await req.json().catch(() => null);
  const parsed = bodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "Corpo inválido — esperado { code, chatId }." },
      { status: 400 },
    );
  }

  try {
    const result = await consumeTelegramLinkCode(
      parsed.data.code,
      parsed.data.chatId,
    );
    if (result.success) {
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json(
      { ok: false, reason: result.reason },
      { status: STATUS_BY_REASON[result.reason] },
    );
  } catch (error) {
    // Só chega aqui uma falha TÉCNICA de verdade (ex.: banco fora do ar no
    // meio da transação) — nunca um código errado/expirado/usado, que já
    // voltou como `reason` tipada acima, sem lançar.
    await logError({
      scope: "notificacoes",
      action: "telegram-link",
      message: "Falha técnica ao processar vínculo de Telegram.",
      error,
    });
    return NextResponse.json(
      { ok: false, error: "Erro interno do servidor." },
      { status: 500 },
    );
  }
}
