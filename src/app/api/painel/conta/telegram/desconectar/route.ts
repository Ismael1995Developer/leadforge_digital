/**
 * POST /api/painel/conta/telegram/desconectar — remove o vínculo Telegram do
 * usuário autenticado (Fase 14). Sempre pelo `userId` da sessão — nunca
 * aceita um id vindo do corpo da requisição.
 */

import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { disconnectTelegram } from "@/lib/telegram/link";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  try {
    const user = await requireAuth();
    await disconnectTelegram(user.id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
