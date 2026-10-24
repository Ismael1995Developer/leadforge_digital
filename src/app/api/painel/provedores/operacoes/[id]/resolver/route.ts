/**
 * POST /api/painel/provedores/operacoes/[id]/resolver — o operador resolve
 * uma operação de RESULTADO INCERTO depois de conferir no provider (PR 5A.6).
 *
 * Corpo: `{ resolution: "APPLIED" | "NOT_APPLIED", appliedAt?, note?,
 * externalRef? }`. Só dois resultados existem — nunca um status arbitrário;
 * tenant e espaço vêm da sessão. Auditoria obrigatória (sem a observação).
 *
 * Admin. Não chama o provider.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { requireAdmin } from "@backend/lib/auth-guard";
import { resolveProviderOperation } from "@backend/lib/provedores/operacao";
import { resolveProviderOperationSchema } from "@backend/lib/provedores/validation";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, { params }: Params) {
  try {
    const user = await requireAdmin();
    const { id } = await params;
    const body = resolveProviderOperationSchema.parse(
      await request.json().catch(() => ({})),
    );
    const [tenantId, space] = await Promise.all([
      getCurrentTenantId(),
      getActiveSpaceId(),
    ]);
    const result = await resolveProviderOperation({
      tenantId,
      space,
      operationId: id,
      userId: user.id,
      actorName: user.name ?? null,
      resolution: body.resolution,
      appliedAt: body.appliedAt ? new Date(body.appliedAt) : undefined,
      note: body.note,
      externalRef: body.externalRef,
    });
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
