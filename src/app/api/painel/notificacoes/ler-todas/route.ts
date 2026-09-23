/**
 * POST /api/painel/notificacoes/ler-todas — marca como lidas todas as
 * notificações não lidas do usuário autenticado, no SEU tenant e nos Spaces
 * permitidos.
 */

import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { getAllowedSpaceIds } from "@/lib/spaces/server";
import { handleApiError } from "@/lib/api";
import { markAllNotificationsRead } from "@/lib/notificacoes/repository";
import { resolveNotificationTenantId } from "@/lib/notificacoes/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  try {
    const user = await requireAuth();
    const allowedSpaces = await getAllowedSpaceIds();
    const tenantId = await resolveNotificationTenantId(user);
    const result = await markAllNotificationsRead({
      tenantId,
      userId: user.id,
      allowedSpaces,
    });
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
