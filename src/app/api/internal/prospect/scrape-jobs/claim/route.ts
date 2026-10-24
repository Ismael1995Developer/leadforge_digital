/**
 * POST /api/internal/prospect/scrape-jobs/claim — o worker Python (Playwright)
 * chama isto num loop de polling pra reivindicar UM job AGENDADO. Autenticação:
 * header X-Prospect-Worker-Key == LEADFORGE_PROSPECT_WORKER_KEY. Claim atômico
 * (ver claimScrapeJob) garante que dois workers concorrentes nunca reivindicam
 * o mesmo job.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@backend/lib/api";
import { requireProspectWorkerAuth } from "@backend/lib/security/prospect-worker-auth";
import { claimScrapeJob } from "@backend/lib/prospect/scrape/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  workerId: z.string().trim().min(1).max(120),
});

export async function POST(req: NextRequest) {
  try {
    requireProspectWorkerAuth(req);
    const body = bodySchema.parse(await req.json());

    const job = await claimScrapeJob({ workerId: body.workerId });
    return NextResponse.json({ job });
  } catch (err) {
    return handleApiError(err);
  }
}
