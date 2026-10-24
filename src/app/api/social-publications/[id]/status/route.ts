/**
 * GET /api/social-publications/:id/status — status por canal de um post
 * (`:id` = postId), consumido pela aba Publicações pra renderizar uma linha
 * por job (Facebook/Instagram): status, tentativas, ID externo, link, erro.
 */
import { NextRequest, NextResponse } from "next/server";
import type { SocialPublicationJob } from "@prisma/client";
import { handleApiError } from "@backend/lib/api";
import { requireAuth } from "@backend/lib/auth-guard";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getJobsForPost } from "@backend/lib/social-publications/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function toJobDTO(job: SocialPublicationJob) {
  return {
    id: job.id,
    channel: job.channel,
    status: job.status,
    scheduledAt: job.scheduledAt.toISOString(),
    attempts: job.attempts,
    maxAttempts: job.maxAttempts,
    externalId: job.externalId,
    permalinkUrl: job.permalinkUrl,
    publishedAt: job.publishedAt ? job.publishedAt.toISOString() : null,
    lastErrorCode: job.lastErrorCode,
    lastErrorMessage: job.lastErrorMessage,
    lastRetryable: job.lastRetryable,
  };
}

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    await requireAuth();
    const { id: postId } = await params;
    const space = await getActiveSpaceId();

    const { post, jobs, aggregateStatus } = await getJobsForPost(postId, space);
    return NextResponse.json({
      postId: post.id,
      aggregateStatus,
      jobs: jobs.map(toJobDTO),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
