/** GET /api/painel/prospect/scrape-jobs/:id — status de um job (polling da UI). */
import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import { getScrapeJob } from "@backend/lib/prospect/scrape/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    await requireAuth();
    const { id } = await params;
    const job = await getScrapeJob(id);
    if (!job) throw new NotFoundError("Job não encontrado.");
    return NextResponse.json({ job });
  } catch (error) {
    return handleApiError(error);
  }
}
