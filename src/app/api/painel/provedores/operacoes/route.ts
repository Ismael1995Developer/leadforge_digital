/**
 * GET /api/painel/provedores/operacoes — operações em providers (PR 5A.6):
 * pendentes ou histórico, paginado. Admin. Tenant e espaço vêm da sessão,
 * nunca da requisição. Não chama nenhum provider.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { requireAdmin } from "@/lib/auth-guard";
import { listProviderOperations } from "@/lib/provedores/operacao";
import { listProviderOperationsQuerySchema } from "@/lib/provedores/validation";
import { getActiveSpaceId } from "@/lib/spaces/server";
import { getCurrentTenantId } from "@/lib/tenant/context";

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
