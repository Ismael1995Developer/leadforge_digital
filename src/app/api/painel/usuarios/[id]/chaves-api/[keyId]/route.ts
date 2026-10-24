import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { revokeAgentApiKey } from "@backend/lib/usuarios/api-keys";
import { requireOwnerScope } from "@backend/lib/usuarios/tenant-scope";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; keyId: string }> };

/**
 * DELETE /api/painel/usuarios/[id]/chaves-api/[keyId] — revoga a chave do
 * agente (definitivo, idempotente; a linha fica para auditoria). Dono da
 * conta ou Master, com o alvo provado membro do mesmo tenant.
 */
export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const scope = await requireOwnerScope();
    const { id, keyId } = await params;
    const apiKey = await revokeAgentApiKey(id, keyId, scope);
    return NextResponse.json({ apiKey });
  } catch (error) {
    return handleApiError(error);
  }
}
