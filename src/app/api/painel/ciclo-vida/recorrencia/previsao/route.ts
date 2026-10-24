/**
 * GET /api/painel/ciclo-vida/recorrencia/previsao — prévia SOMENTE LEITURA da
 * recorrência automática do cliente SaaS (PR 4C.1): quantos clientes ACTIVE
 * ganhariam uma série, de qual 1ª fatura paga, com que periodicidade, valor e
 * próximo vencimento. É o que o operador confere antes de ligar
 * `CUSTOMER_LIFECYCLE_RECURRENCE_ENABLED`.
 *
 * Admin. Tenant e espaço vêm da sessão, nunca da requisição. Não grava nada,
 * não toma lock e não chama o Mercado Pago.
 */

import { NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { requireAdmin } from "@backend/lib/auth-guard";
import { previewLifecycleRecurrence } from "@backend/lib/ciclo-vida/recorrencia-preview";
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
      preview: await previewLifecycleRecurrence({ tenantId, space }),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
