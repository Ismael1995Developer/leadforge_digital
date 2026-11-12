import { NextRequest, NextResponse } from "next/server";
import {
  BadRequestError,
  ForbiddenError,
  handleApiError,
} from "@backend/lib/api";
import { withTenantScope } from "@backend/lib/auth-guard";
import { prisma } from "@backend/lib/prisma";
import {
  chatAfterSchema,
  chatSendSchema,
  readClientChat,
  sendClientMessage,
} from "@backend/lib/saas-chat/repository";
import { organizationIdOfTenant } from "@backend/lib/saas-support/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Chat com a LeadForge (Feature-021.7), por polling. Liberada a tenant SaaS
 * (`withTenantScope`; lista `rotas-tenant-scoped.txt`). A conversa é a da
 * organização da SESSÃO, nunca a do corpo. A agência recebe 403.
 */
export async function GET(req: NextRequest) {
  try {
    return await withTenantScope(async (auth) => {
      if (auth.kind !== "tenant") {
        throw new ForbiddenError("Esta área é do cliente SaaS.");
      }
      const parsed = chatAfterSchema.safeParse({
        after: req.nextUrl.searchParams.get("after") ?? undefined,
      });
      if (!parsed.success) throw new BadRequestError("Parâmetro inválido.");
      const organizationId = await organizationIdOfTenant(
        prisma,
        auth.scope.tenantId,
      );
      if (!organizationId) throw new ForbiddenError("Conta indisponível.");
      return NextResponse.json(
        await readClientChat(prisma, {
          organizationId,
          after: parsed.data.after,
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
      const parsed = chatSendSchema.safeParse(body);
      if (!parsed.success) throw new BadRequestError("Escreva uma mensagem.");
      const organizationId = await organizationIdOfTenant(
        prisma,
        auth.scope.tenantId,
      );
      if (!organizationId) throw new ForbiddenError("Conta indisponível.");
      const { message, created } = await sendClientMessage(prisma, {
        organizationId,
        userId: auth.user.id,
        userName: auth.user.name ?? null,
        data: parsed.data,
      });
      return NextResponse.json({ message }, { status: created ? 201 : 200 });
    });
  } catch (error) {
    return handleApiError(error);
  }
}
