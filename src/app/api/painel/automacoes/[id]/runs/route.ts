import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { listRuns } from "@backend/lib/automacoes/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** GET /api/painel/automacoes/[id]/runs — histórico de execuções. */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const runs = await listRuns(id);
    return NextResponse.json({ runs });
  } catch (error) {
    return handleApiError(error);
  }
}
