/**
 * POST /api/painel/prospect/companies/import — importa empresas selecionadas
 * (resultado de scraping) pro CRM, usando as regras EXISTENTES de dedup
 * (findOrCreatePublicClient + createDeal — ver scrape/import.ts).
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { importScrapeCompaniesToCrm } from "@/lib/prospect/scrape/import";
import { importScrapeCompaniesSchema } from "@/lib/prospect/scrape/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth();
    const parsed = importScrapeCompaniesSchema.parse(await req.json());
    const results = await importScrapeCompaniesToCrm(
      parsed.companyIds,
      user.id,
    );
    return NextResponse.json({ results });
  } catch (error) {
    return handleApiError(error);
  }
}
