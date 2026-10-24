/**
 * POST /api/internal/prospect/scrape-jobs/:id/complete — o worker chama isto
 * ao terminar a coleta normalmente (não por cancelamento — ver .../cancelled
 * pra esse caso).
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@backend/lib/api";
import { requireProspectWorkerAuth } from "@backend/lib/security/prospect-worker-auth";
import { completeScrapeJob } from "@backend/lib/prospect/scrape/repository";
import { scrapeMetricsSchema } from "@backend/lib/prospect/scrape/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  workerId: z.string().trim().min(1).max(120),
  metrics: scrapeMetricsSchema.optional(),
});

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    requireProspectWorkerAuth(req);
    const { id } = await params;
    const body = bodySchema.parse(await req.json());

    const job = await completeScrapeJob(id, body.workerId, body.metrics);
    return NextResponse.json({ job });
  } catch (err) {
    return handleApiError(err);
  }
}
