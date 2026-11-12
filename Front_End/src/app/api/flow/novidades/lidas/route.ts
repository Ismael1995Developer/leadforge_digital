import { NextResponse } from "next/server";
import { ForbiddenError, handleApiError } from "@backend/lib/api";
import { withTenantScope } from "@backend/lib/auth-guard";
import { prisma } from "@backend/lib/prisma";
import { markNewsRead } from "@backend/lib/saas-announcements/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/flow/novidades/lidas — marca como lidas, para o PRÓPRIO usuário da
 * sessão, as novidades que ele vê agora (Feature-020.5). Idempotente. Nunca
 * grava leitura de outro usuário. A agência recebe 403.
 */
export async function POST() {
  try {
    return await withTenantScope(async (auth) => {
      if (auth.kind !== "tenant") {
        throw new ForbiddenError("Esta área é do cliente SaaS.");
      }
      const marked = await markNewsRead(prisma, {
        tenantId: auth.scope.tenantId,
        userId: auth.user.id,
      });
      return NextResponse.json({ ok: true, marked });
    });
  } catch (error) {
    return handleApiError(error);
  }
}
