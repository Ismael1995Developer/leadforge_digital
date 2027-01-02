import { NextResponse } from "next/server";
import { ForbiddenError, handleApiError } from "@backend/lib/api";
import { withTenantScope } from "@backend/lib/auth-guard";
import {
  isProductNotGranted,
  loadFlowAccount,
} from "@backend/lib/saas-quota/account";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/flow/conta — o plano do cliente SaaS (Feature-017.6).
 *
 * Liberada a tenant SaaS (`withTenantScope`; lista `rotas-tenant-scoped.txt`).
 * Por módulo: estado (ativo, só leitura, indisponível, planejado) e, para cada
 * limite, teto e uso MEDIDO NO SERVIDOR, mais o fim da promoção. Sem preço, sem
 * id interno e sem dado de outro membro. A agência recebe 403: a rota é do
 * cliente SaaS. Organização sem o Flow também (Bug-050).
 */
export async function GET() {
  try {
    return await withTenantScope(async (auth) => {
      if (auth.kind !== "tenant") {
        throw new ForbiddenError("Esta área é do cliente SaaS.");
      }
      const account = await loadFlowAccount(
        auth.scope.tenantId,
        auth.user.id,
      ).catch((error) => {
        if (isProductNotGranted(error)) {
          throw new ForbiddenError(
            "Esta organização não tem o LeadForge Flow.",
          );
        }
        throw error;
      });
      if (!account) throw new ForbiddenError("Conta indisponível.");
      return NextResponse.json({ account });
    });
  } catch (error) {
    return handleApiError(error);
  }
}
