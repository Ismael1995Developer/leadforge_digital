import { NextRequest, NextResponse } from "next/server";
import {
  ForbiddenError,
  NotFoundError,
  handleApiError,
} from "@backend/lib/api";
import { withTenantScope } from "@backend/lib/auth-guard";
import { prisma } from "@backend/lib/prisma";
import { dismissAnnouncement } from "@backend/lib/saas-announcements/repository";
import { announcementIdSchema } from "@backend/lib/saas-announcements/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/flow/anuncios/:id/dispensar — o usuário dispensa o anúncio para si
 * (Feature-019.6). Idempotente. Só grava a dispensa do PRÓPRIO usuário da
 * sessão; nunca de outro. A agência recebe 403.
 */
export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const parsed = announcementIdSchema.safeParse(id);
    if (!parsed.success) throw new NotFoundError("anúncio inexistente");
    return await withTenantScope(async (auth) => {
      if (auth.kind !== "tenant") {
        throw new ForbiddenError("Esta área é do cliente SaaS.");
      }
      await dismissAnnouncement(prisma, {
        userId: auth.user.id,
        announcementId: parsed.data,
      });
      return NextResponse.json({ ok: true });
    });
  } catch (error) {
    return handleApiError(error);
  }
}
