/**
 * GET /api/painel/notificacoes/nao-lidas — contador de não lidas do usuário
 * AUTENTICADO. Usado pelo sino do painel para o badge — endpoint pequeno de
 * propósito, pra poder ser chamado em polling sem o custo de listar.
 */

import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { getAllowedSpaceIds } from "@/lib/spaces/server";
import { handleApiError } from "@/lib/api";
import { countUnreadNotifications } from "@/lib/notificacoes/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requireAuth();
    const allowedSpaces = await getAllowedSpaceIds();
    const count = await countUnreadNotifications(user.id, allowedSpaces);
    return NextResponse.json({ count });
  } catch (error) {
    return handleApiError(error);
  }
}
