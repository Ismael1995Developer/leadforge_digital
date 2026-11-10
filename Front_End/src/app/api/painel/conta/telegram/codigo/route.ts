/**
 * POST /api/painel/conta/telegram/codigo — gera um novo código de vínculo
 * pro usuário autenticado (Fase 14). Um código novo invalida qualquer código
 * anterior ainda válido do MESMO usuário (só um vínculo ativo por vez). O
 * valor cru só sai NESTA resposta — nunca fica gravado (só o hash).
 */

import { NextResponse } from "next/server";
import { requireAgencySessionAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { generateTelegramLinkCode } from "@backend/lib/telegram/link";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  try {
    const user = await requireAgencySessionAuth();
    const { code, expiresAt } = await generateTelegramLinkCode(user.id);
    return NextResponse.json({ code, expiresAt: expiresAt.toISOString() });
  } catch (error) {
    return handleApiError(error);
  }
}
