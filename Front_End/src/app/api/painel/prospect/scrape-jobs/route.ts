/**
 * GET/POST /api/painel/prospect/scrape-jobs — Prospecção > Google Maps.
 * POST cria (ou reusa, via `searchId`) uma ProspectSearch e enfileira um
 * ProspectScrapeJob AGENDADO; o worker Python reivindica via
 * /api/internal/prospect/scrape-jobs/claim. Limite de uso e kill switch por
 * tenant são checados dentro de `createScrapeJob` (ver scrape/policy.ts).
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  createScrapeJob,
  listScrapeJobs,
} from "@backend/lib/prospect/scrape/repository";
import { createScrapeJobSchema } from "@backend/lib/prospect/scrape/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireAuth();
    const { searchParams } = new URL(req.url);
    const searchId = searchParams.get("searchId")?.trim() || undefined;
    const page = Math.max(1, Number(searchParams.get("page")) || 1);
    // `{ jobs, total, page, pageSize }` — a lista "Buscas" é paginada.
    return NextResponse.json(await listScrapeJobs({ searchId, page }));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth();
    const parsed = createScrapeJobSchema.parse(await req.json());
    const job = await createScrapeJob(parsed, user.id);
    return NextResponse.json({ job }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
