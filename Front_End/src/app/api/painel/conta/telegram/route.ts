/**
 * GET /api/painel/conta/telegram — estado do vínculo Telegram do usuário
 * autenticado (Fase 14). Nunca devolve `chatId` nem código — só o suficiente
 * pra UI (`CONNECTED`/`NOT_CONNECTED`/`PENDING`, com `expiresAt` quando
 * pendente).
 */

import { NextResponse } from "next/server";
import { requireAgencySessionAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { getTelegramLinkStatus } from "@backend/lib/telegram/link";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requireAgencySessionAuth();
    const status = await getTelegramLinkStatus(user.id);
    return NextResponse.json(status);
  } catch (error) {
    return handleApiError(error);
  }
}
