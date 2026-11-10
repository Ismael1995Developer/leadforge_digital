/**
 * POST /api/painel/conta/telegram/desconectar — remove o vínculo Telegram do
 * usuário autenticado (Fase 14). Sempre pelo `userId` da sessão — nunca
 * aceita um id vindo do corpo da requisição.
 */

import { NextResponse } from "next/server";
import { requireAgencySessionAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { disconnectTelegram } from "@backend/lib/telegram/link";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  try {
    const user = await requireAgencySessionAuth();
    await disconnectTelegram(user.id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
