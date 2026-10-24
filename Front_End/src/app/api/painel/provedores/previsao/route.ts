/**
 * GET /api/painel/provedores/previsao — prévia SOMENTE LEITURA do Provider
 * Framework (PR 5A.4): por provider registrado, quantos clientes ele
 * governaria e quais operações a próxima rodada abriria ou cancelaria. É o
 * que o operador confere antes de incluir a plataforma em
 * `PROVIDER_OPERATIONS_ENABLED`.
 *
 * Admin. Tenant e espaço vêm da sessão, nunca da requisição. Não grava nada e
 * não chama nenhum provider.
 */

import { NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { requireAdmin } from "@backend/lib/auth-guard";
import { previewProviderRollout } from "@backend/lib/provedores/rollout";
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
      preview: await previewProviderRollout({ tenantId, space }),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
