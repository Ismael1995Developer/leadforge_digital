import { NextRequest, NextResponse } from "next/server";
import {
  BadRequestError,
  ForbiddenError,
  handleApiError,
} from "@backend/lib/api";
import { withTenantScope } from "@backend/lib/auth-guard";
import { prisma } from "@backend/lib/prisma";
import {
  npsBodySchema,
  npsStatus,
  submitNps,
} from "@backend/lib/saas-nps/repository";
import { organizationIdOfTenant } from "@backend/lib/saas-support/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Pesquisa de satisfação (Feature-021.3). Liberada a tenant SaaS
 * (`withTenantScope`; lista `rotas-tenant-scoped.txt`). O servidor decide se
 * a pesquisa está devida; a organização vem da SESSÃO. Uma resposta por pessoa
 * e trimestre: reenviar não duplica.
 */
export async function GET() {
  try {
    return await withTenantScope(async (auth) => {
      if (auth.kind !== "tenant") {
        throw new ForbiddenError("Esta área é do cliente SaaS.");
      }
      return NextResponse.json(
        await npsStatus(prisma, {
          tenantId: auth.scope.tenantId,
          userId: auth.user.id,
        }),
      );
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
      const parsed = npsBodySchema.safeParse(body);
      if (!parsed.success) throw new BadRequestError("Nota inválida.");
      const organizationId = await organizationIdOfTenant(
        prisma,
        auth.scope.tenantId,
      );
      if (!organizationId) throw new ForbiddenError("Conta indisponível.");
      const { created } = await submitNps(prisma, {
        organizationId,
        userId: auth.user.id,
        score: parsed.data.score,
        comment: parsed.data.comment,
      });
      return NextResponse.json({ ok: true }, { status: created ? 201 : 200 });
    });
  } catch (error) {
    return handleApiError(error);
  }
}
