/**
 * GET /api/painel/bolten-acoes/previsao — prévia SOMENTE LEITURA das ações
 * manuais na Bolten (PR 4B.1): quantos clientes vinculados estão suspensos ou
 * cancelados e quais pedidos de desativação/reativação a próxima rodada do
 * ciclo de vida abriria. É o que o operador confere antes de ligar
 * `BOLTEN_PROJECT_ACTIONS_ENABLED`.
 *
 * Admin. Tenant e espaço vêm da sessão, nunca da requisição. Não grava nada e
 * não chama a Bolten.
 */

import { NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { requireAdmin } from "@backend/lib/auth-guard";
import { previewBoltenActionRollout } from "@backend/lib/bolten-acoes/rollout";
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
      preview: await previewBoltenActionRollout({ tenantId, space }),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
