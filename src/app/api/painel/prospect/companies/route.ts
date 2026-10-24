/**
 * GET /api/painel/prospect/companies — resultados coletados por scraping,
 * filtrados por job ou pesquisa, pra tela de seleção/importação pro CRM.
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { listScrapeCompanies } from "@backend/lib/prospect/scrape/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireAuth();
    const { searchParams } = new URL(req.url);
    const jobId = searchParams.get("jobId")?.trim() || undefined;
    const searchId = searchParams.get("searchId")?.trim() || undefined;
    const companies = await listScrapeCompanies({ jobId, searchId });
    return NextResponse.json({ companies });
  } catch (error) {
    return handleApiError(error);
  }
}
