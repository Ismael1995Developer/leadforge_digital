/**
 * GET /api/painel/provedores/operacoes — operações em providers (PR 5A.6):
 * pendentes ou histórico, paginado. Admin. Tenant e espaço vêm da sessão,
 * nunca da requisição. Não chama nenhum provider.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { requireAdmin } from "@backend/lib/auth-guard";
import { listProviderOperations } from "@backend/lib/provedores/operacao";
import { listProviderOperationsQuerySchema } from "@backend/lib/provedores/validation";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    await requireAdmin();
    const query = listProviderOperationsQuerySchema.parse(
      Object.fromEntries(request.nextUrl.searchParams),
    );
    const [tenantId, space] = await Promise.all([
      getCurrentTenantId(),
      getActiveSpaceId(),
    ]);
    return NextResponse.json(
      await listProviderOperations({ tenantId, space }, query),
    );
  } catch (error) {
    return handleApiError(error);
  }
}
