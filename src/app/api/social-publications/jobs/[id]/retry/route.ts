/**
 * POST /api/social-publications/jobs/:id/retry — botão "Tentar novamente" de
 * um job em FALHA. Reseta o orçamento de tentativas (clique humano dá
 * orçamento novo — ver plano) e redispara pro n8n.
 */
import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { requireAuth } from "@backend/lib/auth-guard";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { retryJob } from "@backend/lib/social-publications/repository";
import {
  resolveProviderForJob,
  retryPostizTextNow,
} from "@backend/lib/social-publications/postiz-publish";
import { PostizProviderError } from "@backend/lib/social-publications/postiz-provider";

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

    // Job de cliente POSTIZ nunca volta pro n8n — ver retryPostizTextNow.
    if (
      (await resolveProviderForJob({ jobId, tenantId, space })) === "POSTIZ"
    ) {
      const job = await retryPostizTextNow({
        jobId,
        tenantId,
        space,
        requestedById: user.id,
      });
      return NextResponse.json({ ok: true, job, provider: "POSTIZ" });
    }

    const job = await retryJob(jobId, space, user.id);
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
