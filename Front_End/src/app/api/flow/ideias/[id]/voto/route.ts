import { NextRequest, NextResponse } from "next/server";
import {
  BadRequestError,
  ForbiddenError,
  handleApiError,
} from "@backend/lib/api";
import { withTenantScope } from "@backend/lib/auth-guard";
import { prisma } from "@backend/lib/prisma";
import { setVote, voteSchema } from "@backend/lib/saas-ideas/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * PUT /api/flow/ideias/:id/voto — define o voto do PRÓPRIO usuário
 * (Feature-021.5). Idempotente: repetir não duplica. Liberada a tenant SaaS
 * (`withTenantScope`; lista `rotas-tenant-scoped.txt`).
 */
export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const body = await req.json().catch(() => null);
    return await withTenantScope(async (auth) => {
      if (auth.kind !== "tenant") {
        throw new ForbiddenError("Esta área é do cliente SaaS.");
      }
      const parsed = voteSchema.safeParse(body);
      if (!parsed.success) throw new BadRequestError("Voto inválido.");
      const result = await setVote(prisma, {
        ideaId: id,
        userId: auth.user.id,
        voted: parsed.data.voted,
      });
      return NextResponse.json(result);
    });
  } catch (error) {
    return handleApiError(error);
  }
}
