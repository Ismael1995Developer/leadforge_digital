import { NextResponse } from "next/server";
import { ForbiddenError, handleApiError } from "@backend/lib/api";
import { withTenantScope } from "@backend/lib/auth-guard";
import { prisma } from "@backend/lib/prisma";
import { listFlowAnnouncements } from "@backend/lib/saas-announcements/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/flow/anuncios — o que a organização da sessão deve ver agora
 * (Feature-019.6). Liberada a tenant SaaS (`withTenantScope`; lista
 * `rotas-tenant-scoped.txt`). O servidor seleciona pelo pacote e produto DA
 * ORGANIZAÇÃO e entrega só o necessário para exibir: sem segmentação, autor
 * nem datas internas. A agência recebe 403: a rota é do cliente SaaS.
 */
export async function GET() {
  try {
    return await withTenantScope(async (auth) => {
      if (auth.kind !== "tenant") {
        throw new ForbiddenError("Esta área é do cliente SaaS.");
      }
      const items = await listFlowAnnouncements(prisma, {
        tenantId: auth.scope.tenantId,
        userId: auth.user.id,
      });
      if (!items) throw new ForbiddenError("Conta indisponível.");
      return NextResponse.json({ items });
    });
  } catch (error) {
    return handleApiError(error);
  }
}
