import { NextResponse, type NextRequest } from "next/server";
import { BadRequestError, handleApiError } from "@backend/lib/api";
import { withTenantScope } from "@backend/lib/auth-guard";
import { prisma } from "@backend/lib/prisma";
import {
  countUnread,
  listNotifications,
  listQuerySchema,
} from "@backend/lib/saas-client-notifications/repository";
import { notificationContext } from "./context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/flow/notificacoes — central de notificações da PESSOA da sessão
 * (Feature-053.3). Filtros: `categoria`, `arquivadas=1`, `limite`. Liberada a
 * tenant SaaS (`withTenantScope`; lista `rotas-tenant-scoped.txt`).
 */
export async function GET(request: NextRequest) {
  try {
    return await withTenantScope(async (auth) => {
      const ctx = await notificationContext(auth);
      const p = request.nextUrl.searchParams;
      const parsed = listQuerySchema.safeParse({
        ...(p.get("categoria") ? { category: p.get("categoria") } : {}),
        archived: p.get("arquivadas") === "1",
        ...(p.get("limite") ? { limit: Number(p.get("limite")) } : {}),
      });
      if (!parsed.success) throw new BadRequestError("Filtro inválido.");
      const [items, unread] = await Promise.all([
        listNotifications(
          prisma,
          ctx.organizationId,
          ctx.subjectKey,
          parsed.data,
        ),
        countUnread(prisma, ctx.organizationId, ctx.subjectKey),
      ]);
      return NextResponse.json({ items, unread });
    });
  } catch (error) {
    return handleApiError(error);
  }
}
