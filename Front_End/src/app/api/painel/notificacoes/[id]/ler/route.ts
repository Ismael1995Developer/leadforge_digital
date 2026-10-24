/**
 * POST /api/painel/notificacoes/[id]/ler — marca UMA notificação como lida.
 * Sempre escopado ao usuário autenticado, ao SEU tenant e aos Spaces que ele
 * acessa (`markNotificationRead` filtra pelos três) — um `id` de outro
 * usuário, de outro tenant ou de um Space sem acesso dá 404, nunca 200 nem 403
 * (não confirma a existência do registro alheio).
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { getAllowedSpaceIds } from "@backend/lib/spaces/server";
import { markNotificationRead } from "@backend/lib/notificacoes/repository";
import { resolveNotificationTenantId } from "@backend/lib/notificacoes/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const user = await requireAuth();
    const { id } = await params;
    const allowedSpaces = await getAllowedSpaceIds();
    const tenantId = await resolveNotificationTenantId(user);
    await markNotificationRead(id, {
      tenantId,
      userId: user.id,
      allowedSpaces,
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
