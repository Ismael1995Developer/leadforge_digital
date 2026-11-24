import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { BadRequestError, handleApiError } from "@backend/lib/api";
import { withTenantScope } from "@backend/lib/auth-guard";
import { prisma } from "@backend/lib/prisma";
import {
  archive,
  markRead,
} from "@backend/lib/saas-client-notifications/repository";
import { notificationContext } from "../context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({ acao: z.enum(["ler", "arquivar"]) }).strict();

/**
 * POST /api/flow/notificacoes/:id — marca como lida ou arquiva, só para a
 * pessoa da sessão. Id de outra organização responde 404 (Feature-053.3).
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    return await withTenantScope(async (auth) => {
      const ctx = await notificationContext(auth);
      const { id } = await params;
      const body = bodySchema.safeParse(await request.json().catch(() => null));
      if (!body.success) throw new BadRequestError("Ação inválida.");
      const run = body.data.acao === "ler" ? markRead : archive;
      await run(prisma, ctx.organizationId, ctx.subjectKey, id);
      return NextResponse.json({ ok: true });
    });
  } catch (error) {
    return handleApiError(error);
  }
}
