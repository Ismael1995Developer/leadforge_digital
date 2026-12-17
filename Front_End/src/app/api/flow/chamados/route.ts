import { NextRequest, NextResponse, after } from "next/server";
import {
  BadRequestError,
  ForbiddenError,
  handleApiError,
} from "@backend/lib/api";
import { withTenantScope } from "@backend/lib/auth-guard";
import { prisma } from "@backend/lib/prisma";
import {
  createSupportRequest,
  listSupportRequests,
  organizationIdOfTenant,
} from "@backend/lib/saas-support/repository";
import { supportRequestSchema } from "@backend/lib/saas-support/validation";
import { queueSupportTicketsNow } from "@backend/lib/agendador/trigger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Chamados do cliente SaaS (Feature-019.8). Liberada a tenant SaaS
 * (`withTenantScope`; lista `rotas-tenant-scoped.txt`). A organização vem da
 * SESSÃO, nunca do corpo; o cliente só vê e abre os pedidos da própria
 * organização. A agência recebe 403: a rota é do cliente SaaS. O pedido vira
 * ticket na fila da agência por uma rotina dela, fora desta rota: o POST só
 * pede que ela rode na hora (`queueSupportTicketsNow`), depois da resposta.
 */

/** GET — os pedidos da organização, do mais novo ao mais antigo. */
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
      const items = await listSupportRequests(prisma, organizationId);
      return NextResponse.json({ items });
    });
  } catch (error) {
    return handleApiError(error);
  }
}

/** POST — registra um pedido. Idempotente pela chave do formulário. */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    return await withTenantScope(async (auth) => {
      if (auth.kind !== "tenant") {
        throw new ForbiddenError("Esta área é do cliente SaaS.");
      }
      const parsed = supportRequestSchema.safeParse(body);
      if (!parsed.success) {
        throw new BadRequestError(
          parsed.error.issues[0]?.message ?? "Dados inválidos.",
        );
      }
      const organizationId = await organizationIdOfTenant(
        prisma,
        auth.scope.tenantId,
      );
      if (!organizationId) throw new ForbiddenError("Conta indisponível.");
      const { request, created } = await createSupportRequest(prisma, {
        organizationId,
        userId: auth.user.id,
        data: parsed.data,
      });
      if (created) queueSupportTicketsNow(after);
      return NextResponse.json({ request }, { status: created ? 201 : 200 });
    });
  } catch (error) {
    return handleApiError(error);
  }
}
