/**
 * GET /api/painel/precifica/external-addons/custo-previsto — custo Bolten
 * PREVISTO do mês corrente e margem estimada por cliente (PR 4D.1).
 *
 * Somente leitura e somente admin do tenant (mesmo guard da rentabilidade das
 * assinaturas): expõe custo e margem. Estimativa — não grava nada, não gera
 * conta a pagar, não entra no lucro realizado e não chama a Bolten.
 */
import { NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getBoltenCostForecast } from "@backend/lib/external-addons/bolten-cost-live";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const access = await requireTenantAdmin();
    const space = await getActiveSpaceId();
    return NextResponse.json({
      forecast: await getBoltenCostForecast({
        tenantId: access.tenantId,
        space,
      }),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
