/**
 * POST /api/painel/prospect/companies/import — importa empresas selecionadas
 * (resultado de scraping/enriquecimento) pro CRM, usando as regras
 * EXISTENTES de dedup (findOrCreateClientIdentity + createDeal — ver
 * scrape/import.ts). Uma empresa com dado inválido no lote não derruba as
 * demais — ver `ImportResult.error`.
 *
 * Com `{ jobId }` no lugar de `{ companyIds }` é o "Importar todos" de uma
 * busca: a lista de empresas sai do servidor (`importScrapeJobToCrm`).
 * Com `{ all: true }` é o "Importar todas as buscas"
 * (`importAllScrapeJobsToCrm`).
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  importAllScrapeJobsToCrm,
  importScrapeCompaniesToCrm,
  importScrapeJobToCrm,
} from "@backend/lib/prospect/scrape/import";
import { importScrapeCompaniesSchema } from "@backend/lib/prospect/scrape/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth();
    const parsed = importScrapeCompaniesSchema.parse(await req.json());
    const results = parsed.all
      ? await importAllScrapeJobsToCrm(user.id)
      : parsed.jobId
        ? await importScrapeJobToCrm(parsed.jobId, user.id)
        : await importScrapeCompaniesToCrm(parsed.companyIds ?? [], user.id);
    return NextResponse.json({ results });
  } catch (error) {
    return handleApiError(error);
  }
}
