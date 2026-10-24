/**
 * GET /api/painel/ciclo-vida/recorrencia/diagnostico — diagnóstico SOMENTE
 * LEITURA das séries de recorrência do ciclo de vida (PR 4C.2): séries que não
 * andam sozinhas, com mais de uma pendente, sem identidade completa, de
 * cliente cancelado com cobrança futura ou com fatura de outro tenant/espaço.
 *
 * Admin. Tenant e espaço vêm da sessão, nunca da requisição. Não repara nada,
 * não grava e não chama o gateway.
 */

import { NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { requireAdmin } from "@backend/lib/auth-guard";
import { diagnoseLifecycleRecurrence } from "@backend/lib/ciclo-vida/recorrencia-diagnostico";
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
      diagnosis: await diagnoseLifecycleRecurrence({ tenantId, space }),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
