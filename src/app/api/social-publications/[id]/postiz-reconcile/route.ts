/**
 * POST /api/social-publications/:id/postiz-reconcile — conferência de um job
 * POSTIZ travado em resultado incerto. Substitui deliberadamente qualquer
 * "forçar retry": o desbloqueio só acontece se o Postiz confirmar que a
 * publicação não existe. Ver postiz-reconcile.ts.
 */
import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { requireAuth } from "@backend/lib/auth-guard";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { reconcilePostizOutcome } from "@backend/lib/social-publications/postiz-reconcile";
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

    const result = await reconcilePostizOutcome({
      jobId,
      tenantId,
      space,
      requestedById: user.id,
    });

    return NextResponse.json({
      ok: true,
      outcome: result.outcome,
      message: result.message,
      job: result.job,
    });
  } catch (error) {
    if (error instanceof PostizProviderError) {
      return NextResponse.json(
        { error: error.message, status: error.code },
        { status: error.code === "BAD_REQUEST" ? 400 : 503 },
      );
    }
    return handleApiError(error);
  }
}
