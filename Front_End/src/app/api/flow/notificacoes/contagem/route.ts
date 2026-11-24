import { NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { withTenantScope } from "@backend/lib/auth-guard";
import { prisma } from "@backend/lib/prisma";
import { countUnread } from "@backend/lib/saas-client-notifications/repository";
import { notificationContext } from "../context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/flow/notificacoes/contagem — só o número do sino (máx. 99). */
export async function GET() {
  try {
    return await withTenantScope(async (auth) => {
      const ctx = await notificationContext(auth);
      return NextResponse.json({
        unread: await countUnread(prisma, ctx.organizationId, ctx.subjectKey),
      });
    });
  } catch (error) {
    return handleApiError(error);
  }
}
