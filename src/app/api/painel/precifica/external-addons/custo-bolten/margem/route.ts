/**
 * Margem por cliente e plano (PR 4D.3) — painel do admin.
 *
 * GET ?competence=AAAA-MM&clientId=&plan=  → receita × custo Bolten × outros
 * custos atribuíveis, por cliente e plano (somente leitura).
 *
 * Somente admin do tenant (expõe custo e margem). Tenant e espaço vêm da
 * sessão; nenhum parâmetro do cliente os altera. Nada aqui chama a Bolten.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@backend/lib/api";
import { getBoltenMarginReport } from "@backend/lib/external-addons/bolten-margin-repository";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const querySchema = z
  .object({
    competence: z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
      .nullable(),
    clientId: z.string().min(1).max(64).nullable(),
    plan: z.string().min(1).max(160).nullable(),
  })
  .strict();

export async function GET(request: NextRequest) {
  try {
    const access = await requireTenantAdmin();
    const space = await getActiveSpaceId();
    const params = request.nextUrl.searchParams;
    const query = querySchema.parse({
      competence: params.get("competence"),
      clientId: params.get("clientId"),
      plan: params.get("plan"),
    });
    return NextResponse.json({
      report: await getBoltenMarginReport(
        { tenantId: access.tenantId, space },
        query.competence,
        { clientId: query.clientId, planKey: query.plan },
      ),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
