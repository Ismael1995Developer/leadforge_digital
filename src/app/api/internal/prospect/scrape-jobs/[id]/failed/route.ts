/**
 * POST /api/internal/prospect/scrape-jobs/:id/failed — o worker chama isto
 * quando a coleta não pôde continuar (erro do Playwright, timeout interno,
 * site do Google Maps mudou de estrutura, etc.).
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@backend/lib/api";
import { requireProspectWorkerAuth } from "@backend/lib/security/prospect-worker-auth";
import { failScrapeJob } from "@backend/lib/prospect/scrape/repository";
import { failScrapeJobSchema } from "@backend/lib/prospect/scrape/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = failScrapeJobSchema.extend({
  workerId: z.string().trim().min(1).max(120),
});

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    requireProspectWorkerAuth(req);
    const { id } = await params;
    const body = bodySchema.parse(await req.json());

    const job = await failScrapeJob(id, body.workerId, body.message);
    return NextResponse.json({ job });
  } catch (err) {
    return handleApiError(err);
  }
}
