/**
 * POST /api/painel/notificacoes/ler-todas — marca como lidas todas as
 * notificações não lidas do usuário autenticado, nos Spaces permitidos.
 */

import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { getAllowedSpaceIds } from "@/lib/spaces/server";
import { handleApiError } from "@/lib/api";
import { markAllNotificationsRead } from "@/lib/notificacoes/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  try {
    const user = await requireAuth();
    const allowedSpaces = await getAllowedSpaceIds();
    const result = await markAllNotificationsRead(user.id, allowedSpaces);
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
