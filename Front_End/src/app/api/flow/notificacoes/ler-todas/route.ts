import { NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { withTenantScope } from "@backend/lib/auth-guard";
import { prisma } from "@backend/lib/prisma";
import { markAllRead } from "@backend/lib/saas-client-notifications/repository";
import { notificationContext } from "../context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/flow/notificacoes/ler-todas — as pendentes da pessoa da sessão. */
export async function POST() {
  try {
    return await withTenantScope(async (auth) => {
      const ctx = await notificationContext(auth);
      const marked = await markAllRead(
        prisma,
        ctx.organizationId,
        ctx.subjectKey,
      );
      return NextResponse.json({ marked });
    });
  } catch (error) {
    return handleApiError(error);
  }
}
