/**
 * POST /api/painel/prospect/scrape-jobs/:id/cancel — pede o cancelamento de
 * um job. Se ainda não foi reivindicado, cancela na hora; se já está em
 * processamento, só sinaliza (`cancelRequestedAt`) — o worker confere isso
 * no próximo heartbeat e confirma via
 * /api/internal/prospect/scrape-jobs/:id/cancelled.
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { requestCancelScrapeJob } from "@backend/lib/prospect/scrape/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireAuth();
    const { id } = await params;
    const job = await requestCancelScrapeJob(id, user.id);
    return NextResponse.json({ job });
  } catch (error) {
    return handleApiError(error);
  }
}
