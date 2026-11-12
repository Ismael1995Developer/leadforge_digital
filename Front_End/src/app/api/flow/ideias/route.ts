import { NextRequest, NextResponse } from "next/server";
import {
  BadRequestError,
  ForbiddenError,
  handleApiError,
} from "@backend/lib/api";
import { withTenantScope } from "@backend/lib/auth-guard";
import { prisma } from "@backend/lib/prisma";
import {
  createIdea,
  ideaCreateSchema,
  listFlowIdeas,
} from "@backend/lib/saas-ideas/repository";
import { organizationIdOfTenant } from "@backend/lib/saas-support/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Ideias de funcionalidade (Feature-021.5). Liberada a tenant SaaS
 * (`withTenantScope`; lista `rotas-tenant-scoped.txt`). Organização e usuário
 * vêm da SESSÃO. Lista as ideias aprovadas (sem expor quem sugeriu) e as
 * pendentes do próprio usuário. A agência recebe 403.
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
      const items = await listFlowIdeas(prisma, {
        organizationId,
        userId: auth.user.id,
      });
      return NextResponse.json({ items });
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    return await withTenantScope(async (auth) => {
      if (auth.kind !== "tenant") {
        throw new ForbiddenError("Esta área é do cliente SaaS.");
      }
      const parsed = ideaCreateSchema.safeParse(body);
      if (!parsed.success) {
        throw new BadRequestError("Informe um título e uma descrição.");
      }
      const organizationId = await organizationIdOfTenant(
        prisma,
        auth.scope.tenantId,
      );
      if (!organizationId) throw new ForbiddenError("Conta indisponível.");
      const idea = await createIdea(prisma, {
        organizationId,
        userId: auth.user.id,
        data: parsed.data,
      });
      return NextResponse.json(idea, { status: 201 });
    });
  } catch (error) {
    return handleApiError(error);
  }
}
