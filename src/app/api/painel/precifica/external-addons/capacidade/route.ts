/**
 * GET /api/painel/precifica/external-addons/capacidade — rentabilidade das
 * assinaturas compartilhadas (custo × capacidade × receita atribuída). Só
 * agrega números do próprio banco; nenhuma credencial de fornecedor sai daqui.
 */
import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { getActiveSpaceId } from "@/lib/spaces/server";
import { listCapacityAddonMetrics } from "@/lib/external-addons/capacity-metrics";
import { requireTenantAdmin } from "@/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireTenantAdmin();
    const space = await getActiveSpaceId();
    return NextResponse.json({
      metrics: await listCapacityAddonMetrics(space),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
