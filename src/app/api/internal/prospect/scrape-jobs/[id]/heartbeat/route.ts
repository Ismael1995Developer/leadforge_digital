/**
 * POST /api/internal/prospect/scrape-jobs/:id/heartbeat — o worker chama
 * isto entre cada empresa processada. A resposta `cancelRequested` é o único
 * mecanismo de cancelamento: o worker nunca é morto à força pelo servidor,
 * ele mesmo interrompe a coleta ao ver `cancelRequested: true` e chama
 * .../cancelled em seguida.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@backend/lib/api";
import { requireProspectWorkerAuth } from "@backend/lib/security/prospect-worker-auth";
import { heartbeatScrapeJob } from "@backend/lib/prospect/scrape/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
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

    const result = await heartbeatScrapeJob(id, body.workerId);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
