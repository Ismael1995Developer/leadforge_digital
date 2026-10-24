/**
 * POST /api/painel/bolten-acoes/[id]/confirmar — o operador registra que
 * executou a ação na Área do Parceiro da Bolten (PR 4B.2).
 *
 * Corpo: `{ appliedAt?: ISO, note?: string }`. Nada mais é aceito; tenant e
 * espaço vêm da sessão. A ação é relida e revalidada no servidor sob os locks
 * (Deal → cliente → projeto): se ficou velha, 409 e a sync a cancela. Confirmar
 * de novo uma ação já APPLIED devolve o estado atual (200, sem novo evento).
 *
 * Admin. Não chama a Bolten.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { requireAdmin } from "@backend/lib/auth-guard";
import { confirmBoltenAction } from "@backend/lib/bolten-acoes/operacao";
import { confirmBoltenActionSchema } from "@backend/lib/bolten-acoes/validation";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, { params }: Params) {
  try {
    const user = await requireAdmin();
    const { id } = await params;
    const body = confirmBoltenActionSchema.parse(
      await request.json().catch(() => ({})),
    );
    const [tenantId, space] = await Promise.all([
      getCurrentTenantId(),
      getActiveSpaceId(),
    ]);
    const result = await confirmBoltenAction({
      tenantId,
      space,
      actionId: id,
      userId: user.id,
      actorName: user.name ?? null,
      appliedAt: body.appliedAt ? new Date(body.appliedAt) : undefined,
      note: body.note,
    });
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
