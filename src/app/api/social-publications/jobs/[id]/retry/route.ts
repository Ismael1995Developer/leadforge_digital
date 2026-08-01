/**
 * POST /api/social-publications/jobs/:id/retry — botão "Tentar novamente" de
 * um job em FALHA. Reseta o orçamento de tentativas (clique humano dá
 * orçamento novo — ver plano) e redispara pro n8n.
 */
import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { requireAuth } from "@/lib/auth-guard";
import { getActiveSpaceId } from "@/lib/spaces/server";
import { retryJob } from "@/lib/social-publications/repository";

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

    const job = await retryJob(jobId, space, user.id);
    return NextResponse.json({ ok: true, job });
  } catch (err) {
    return handleApiError(err);
  }
}
