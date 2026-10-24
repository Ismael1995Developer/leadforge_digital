/**
 * GET /api/painel/notificacoes — lista as notificações do usuário
 * AUTENTICADO, paginado. Os TRÊS limites vêm do servidor, nunca da query
 * string: `userId` de `requireAuth()`, Spaces de `getAllowedSpaceIds()` e o
 * tenant de `resolveNotificationTenantId()` (que o prova no banco).
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { getAllowedSpaceIds } from "@backend/lib/spaces/server";
import { handleApiError } from "@backend/lib/api";
import { listNotifications } from "@backend/lib/notificacoes/repository";
import { resolveNotificationTenantId } from "@backend/lib/notificacoes/tenant";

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
    const tenantId = await resolveNotificationTenantId(user);

    const params = req.nextUrl.searchParams;
    const result = await listNotifications(
      { tenantId, userId: user.id, allowedSpaces },
      {
        page: numberParam(params.get("page")),
        pageSize: numberParam(params.get("pageSize")),
      },
    );

    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
