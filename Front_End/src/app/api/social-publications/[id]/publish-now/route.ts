/**
 * POST /api/social-publications/:id/publish-now — botão "Publicar agora" da
 * aba Publicações. `:id` é o JOB (não o post) — cada canal publica
 * independente. Checa todas as pré-condições (aprovado, integração ativa,
 * mídia HTTPS pública, job ainda AGENDADO) antes de disparar o n8n.
 *
 * Um job sai por UM executor só: cliente com opt-in POSTIZ publica pelo
 * provider (texto/Facebook nesta fase, com pré-condições próprias — não exige
 * mídia nem integração Meta); todo o resto segue o fluxo legado intacto.
 */
import { NextRequest, NextResponse } from "next/server";
import { BadRequestError, handleApiError } from "@backend/lib/api";
import { requireAuth } from "@backend/lib/auth-guard";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import {
  getPublishPreconditionContext,
  requestPublishNow,
} from "@backend/lib/social-publications/repository";
import {
  publishPostizTextNow,
  resolveProviderForJob,
} from "@backend/lib/social-publications/postiz-publish";
import { PostizProviderError } from "@backend/lib/social-publications/postiz-provider";
import { validatePublishPreconditions } from "@backend/lib/social-publications/preconditions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireAuth();
    const { id: jobId } = await params;
    const [space, tenantId] = await Promise.all([
      getActiveSpaceId(),
      getCurrentTenantId(),
    ]);

    if (
      (await resolveProviderForJob({ jobId, tenantId, space })) === "POSTIZ"
    ) {
      const job = await publishPostizTextNow({
        jobId,
        tenantId,
        space,
        requestedById: user.id,
      });
      return NextResponse.json({ ok: true, job, provider: "POSTIZ" });
    }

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
    return NextResponse.json({ ok: true, job, provider: "LEGACY" });
  } catch (err) {
    if (err instanceof PostizProviderError) {
      return NextResponse.json(
        {
          error: err.message,
          status: err.code,
          outcomeUnknown: err.outcomeUnknown,
        },
        { status: err.code === "BAD_REQUEST" ? 400 : 503 },
      );
    }
    return handleApiError(err);
  }
}
