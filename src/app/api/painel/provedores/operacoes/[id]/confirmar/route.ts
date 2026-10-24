/**
 * POST /api/painel/provedores/operacoes/[id]/confirmar — o operador registra
 * que executou a operação no provider (PR 5A.6).
 *
 * Corpo: `{ appliedAt?: ISO, note?: string, externalRef?: string }` (o
 * `externalRef` só vale num PROVISION). Nada mais é aceito; tenant e espaço
 * vêm da sessão. A operação é relida e revalidada no servidor sob os locks: se
 * ficou velha, 409 e a sync a cancela. Confirmar de novo uma operação já
 * APPLIED devolve o estado atual (200, sem novo evento nem novo vínculo).
 *
 * Admin. Não chama o provider.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { requireAdmin } from "@backend/lib/auth-guard";
import { confirmProviderOperation } from "@backend/lib/provedores/operacao";
import { confirmProviderOperationSchema } from "@backend/lib/provedores/validation";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, { params }: Params) {
  try {
    const user = await requireAdmin();
    const { id } = await params;
    const body = confirmProviderOperationSchema.parse(
      await request.json().catch(() => ({})),
    );
    const [tenantId, space] = await Promise.all([
      getCurrentTenantId(),
      getActiveSpaceId(),
    ]);
    const result = await confirmProviderOperation({
      tenantId,
      space,
      operationId: id,
      userId: user.id,
      actorName: user.name ?? null,
      appliedAt: body.appliedAt ? new Date(body.appliedAt) : undefined,
      note: body.note,
      externalRef: body.externalRef,
    });
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
