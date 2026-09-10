/**
 * POST /api/internal/prospect/scrape-jobs/:id/results — o worker envia
 * resultados EM LOTE (não uma request por empresa) conforme coleta. Nunca
 * confia cegamente no payload: `appendScrapeResultsSchema` valida cada campo
 * na borda antes de `appendScrapeResults` aplicar a deduplicação em camadas.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api";
import { requireProspectWorkerAuth } from "@/lib/security/prospect-worker-auth";
import { appendScrapeResults } from "@/lib/prospect/scrape/repository";
import { appendScrapeResultsSchema } from "@/lib/prospect/scrape/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = appendScrapeResultsSchema.extend({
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

    const result = await appendScrapeResults(id, body.workerId, body.empresas);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
