import { NextRequest, NextResponse } from "next/server";
import {
  ForbiddenError,
  NotFoundError,
  handleApiError,
} from "@backend/lib/api";
import { withTenantScope } from "@backend/lib/auth-guard";
import { prisma } from "@backend/lib/prisma";
import {
  getSupportRequest,
  organizationIdOfTenant,
} from "@backend/lib/saas-support/repository";
import { supportRequestIdSchema } from "@backend/lib/saas-support/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/flow/chamados/:id — um pedido da PRÓPRIA organização (Feature-019.8).
 * Pedido de outra organização, inexistente ou id malformado é 404, sem pista.
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const parsed = supportRequestIdSchema.safeParse(id);
    if (!parsed.success) throw new NotFoundError("chamado inexistente");
    return await withTenantScope(async (auth) => {
      if (auth.kind !== "tenant") {
        throw new ForbiddenError("Esta área é do cliente SaaS.");
      }
      const organizationId = await organizationIdOfTenant(
        prisma,
        auth.scope.tenantId,
      );
      if (!organizationId) throw new ForbiddenError("Conta indisponível.");
      const request = await getSupportRequest(
        prisma,
        organizationId,
        parsed.data,
      );
      return NextResponse.json({ request });
    });
  } catch (error) {
    return handleApiError(error);
  }
}
