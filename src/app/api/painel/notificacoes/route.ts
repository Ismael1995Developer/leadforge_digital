/**
 * GET /api/painel/notificacoes — lista as notificações do usuário
 * AUTENTICADO, paginado. `userId` nunca vem do client — sempre
 * `requireAuth()`; Spaces sempre `getAllowedSpaceIds()` (nunca um Space
 * arbitrário da query string).
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { getAllowedSpaceIds } from "@/lib/spaces/server";
import { handleApiError } from "@/lib/api";
import { listNotifications } from "@/lib/notificacoes/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function numberParam(value: string | null): number | undefined {
  if (!value) return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

export async function GET(req: NextRequest) {
  try {
    const user = await requireAuth();
    const allowedSpaces = await getAllowedSpaceIds();

    const params = req.nextUrl.searchParams;
    const result = await listNotifications(user.id, allowedSpaces, {
      page: numberParam(params.get("page")),
      pageSize: numberParam(params.get("pageSize")),
    });

    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
