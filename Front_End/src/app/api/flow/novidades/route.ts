import { NextResponse } from "next/server";
import { ForbiddenError, handleApiError } from "@backend/lib/api";
import { withTenantScope } from "@backend/lib/auth-guard";
import { prisma } from "@backend/lib/prisma";
import { listFlowNews } from "@backend/lib/saas-announcements/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/flow/novidades — a central de novidades da organização da sessão
 * (Feature-020.5). Liberada a tenant SaaS (`withTenantScope`; lista
 * `rotas-tenant-scoped.txt`). O servidor seleciona pelo plano e produto DA
 * ORGANIZAÇÃO e devolve só o necessário, com o que o usuário já leu e o total
 * de não lidas. A agência recebe 403.
 */
export async function GET() {
  try {
    return await withTenantScope(async (auth) => {
      if (auth.kind !== "tenant") {
        throw new ForbiddenError("Esta área é do cliente SaaS.");
      }
      const news = await listFlowNews(prisma, {
        tenantId: auth.scope.tenantId,
        userId: auth.user.id,
      });
      if (!news) throw new ForbiddenError("Conta indisponível.");
      return NextResponse.json(news);
    });
  } catch (error) {
    return handleApiError(error);
  }
}
