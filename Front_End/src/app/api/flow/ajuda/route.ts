import { NextRequest, NextResponse } from "next/server";
import { ForbiddenError, handleApiError } from "@backend/lib/api";
import { withTenantScope } from "@backend/lib/auth-guard";
import { prisma } from "@backend/lib/prisma";
import { searchHelpArticles } from "@backend/lib/saas-help/repository";
import { helpSearchSchema } from "@backend/lib/saas-help/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/flow/ajuda?q=&category= — base de conhecimento (Feature-021.2).
 * Liberada a tenant SaaS (`withTenantScope`; lista `rotas-tenant-scoped.txt`).
 * Só artigos publicados, texto puro. A agência recebe 403.
 */
export async function GET(req: NextRequest) {
  try {
    return await withTenantScope(async (auth) => {
      if (auth.kind !== "tenant") {
        throw new ForbiddenError("Esta área é do cliente SaaS.");
      }
      const sp = req.nextUrl.searchParams;
      const parsed = helpSearchSchema.safeParse({
        q: sp.get("q") ?? undefined,
        category: sp.get("category") ?? undefined,
      });
      if (!parsed.success) {
        return NextResponse.json({ items: [], categories: [] });
      }
      return NextResponse.json(await searchHelpArticles(prisma, parsed.data));
    });
  } catch (error) {
    return handleApiError(error);
  }
}
