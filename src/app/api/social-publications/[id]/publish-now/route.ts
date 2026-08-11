/**
 * POST /api/social-publications/:id/publish-now — botão "Publicar agora" da
 * aba Publicações. `:id` é o JOB (não o post) — cada canal publica
 * independente. Checa todas as pré-condições (aprovado, integração ativa,
 * mídia HTTPS pública, job ainda AGENDADO) antes de disparar o n8n.
 */
import { NextRequest, NextResponse } from "next/server";
import { BadRequestError, handleApiError } from "@/lib/api";
import { requireAuth } from "@/lib/auth-guard";
import { getActiveSpaceId } from "@/lib/spaces/server";
import {
  getPublishPreconditionContext,
  requestPublishNow,
} from "@/lib/social-publications/repository";
import { validatePublishPreconditions } from "@/lib/social-publications/preconditions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireAuth();
    const { id: jobId } = await params;
    const space = await getActiveSpaceId();

    const ctx = await getPublishPreconditionContext(jobId, space);
    const check = validatePublishPreconditions({
      postStatus: ctx.post.status,
      integrationStatus: ctx.integrationStatus,
      hasIntegrationExternalId: ctx.hasIntegrationExternalId,
      hasHttpsMedia: ctx.hasHttpsMedia,
      jobStatus: ctx.job.status,
    });
    if (!check.ok) {
      throw new BadRequestError(
        check.reason ?? "Não é possível publicar agora.",
      );
    }

    const job = await requestPublishNow(jobId, space, user.id);
    return NextResponse.json({ ok: true, job });
  } catch (err) {
    return handleApiError(err);
  }
}
