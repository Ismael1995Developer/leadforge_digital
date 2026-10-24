/**
 * GET /api/painel/provedores — resumo dos providers (PR 5A.8): modo,
 * capabilities, configuração OK/ausente, contadores e última ação. Admin.
 * Tenant e espaço vêm da sessão. Somente leitura; nunca devolve segredo, id de
 * conta nem payload, e não chama nenhum provider.
 */

import { NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { requireAdmin } from "@backend/lib/auth-guard";
import { getProvidersOverview } from "@backend/lib/provedores/overview";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAdmin();
    const [tenantId, space] = await Promise.all([
      getCurrentTenantId(),
      getActiveSpaceId(),
    ]);
    return NextResponse.json({
      providers: await getProvidersOverview({ tenantId, space }),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
