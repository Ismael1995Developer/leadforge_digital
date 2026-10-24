/**
 * GET /api/painel/bolten-acoes?view=pending|history&page=N — fila e histórico
 * das ações manuais na Bolten (PR 4B.2), paginados.
 *
 * Admin. Tenant e espaço vêm da sessão, nunca da requisição. Somente leitura
 * e sem chamada à Bolten.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { requireAdmin } from "@backend/lib/auth-guard";
import { listBoltenActions } from "@backend/lib/bolten-acoes/operacao";
import { listBoltenActionsQuerySchema } from "@backend/lib/bolten-acoes/validation";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    await requireAdmin();
    const query = listBoltenActionsQuerySchema.parse(
      Object.fromEntries(request.nextUrl.searchParams),
    );
    const [tenantId, space] = await Promise.all([
      getCurrentTenantId(),
      getActiveSpaceId(),
    ]);
    return NextResponse.json(
      await listBoltenActions({ tenantId, space }, query),
    );
  } catch (error) {
    return handleApiError(error);
  }
}
