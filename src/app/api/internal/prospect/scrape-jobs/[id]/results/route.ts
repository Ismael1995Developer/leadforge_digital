/**
 * POST /api/internal/prospect/scrape-jobs/:id/results — o worker envia
 * resultados EM LOTE (não uma request por empresa) conforme coleta. Nunca
 * confia cegamente no payload: `appendScrapeResultsSchema` valida cada campo
 * na borda antes de `appendScrapeResults` aplicar a deduplicação em camadas.
 *
 * Campo opcional inválido é descartado na validação (não recusa mais a
 * empresa). O que ainda recusa (identidade inválida, lote vazio/grande
 * demais) vira 400 E fica no log técnico com os CAMINHOS e códigos dos
 * campos — nunca os valores, que são dado de terceiro.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@backend/lib/api";
import { logWarn } from "@backend/lib/observability/logger";
import { requireProspectWorkerAuth } from "@backend/lib/security/prospect-worker-auth";
import { appendScrapeResults } from "@backend/lib/prospect/scrape/repository";
import { appendScrapeResultsSchema } from "@backend/lib/prospect/scrape/validation";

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
    const parsed = bodySchema.safeParse(await req.json());
    if (!parsed.success) {
      await logWarn({
        scope: "prospect.scrape.worker",
        action: "results_rejected",
        message: "Lote de resultados do worker recusado na validação.",
        requestId: id,
        metadata: {
          jobId: id,
          issues: parsed.error.issues.map((i) => ({
            path: i.path.join("."),
            code: i.code,
          })),
        },
      });
      throw parsed.error;
    }
    const body = parsed.data;

    const result = await appendScrapeResults(id, body.workerId, body.empresas);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
