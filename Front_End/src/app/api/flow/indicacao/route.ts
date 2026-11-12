import { NextResponse } from "next/server";
import { ForbiddenError, handleApiError } from "@backend/lib/api";
import { withTenantScope } from "@backend/lib/auth-guard";
import { prisma } from "@backend/lib/prisma";
import { getFlowReferral } from "@backend/lib/saas-referral/repository";
import { organizationIdOfTenant } from "@backend/lib/saas-support/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/flow/indicacao — o código de indicação da organização da sessão e
 * quantos indicou e converteu (Feature-021.6). Liberada a tenant SaaS
 * (`withTenantScope`; lista `rotas-tenant-scoped.txt`). A organização vem da
 * SESSÃO. A agência recebe 403.
 */
export async function GET() {
  try {
    return await withTenantScope(async (auth) => {
      if (auth.kind !== "tenant") {
        throw new ForbiddenError("Esta área é do cliente SaaS.");
      }
      const organizationId = await organizationIdOfTenant(
        prisma,
        auth.scope.tenantId,
      );
      if (!organizationId) throw new ForbiddenError("Conta indisponível.");
      return NextResponse.json(await getFlowReferral(prisma, organizationId));
    });
  } catch (error) {
    return handleApiError(error);
  }
}
