import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { getResumo } from "@backend/lib/campanhas/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/painel/campanhas/resumo?clientId&year&month — visão geral do mês. */
export async function GET(req: NextRequest) {
  try {
    await requireAuth();
    const { searchParams } = new URL(req.url);
    const clientId = searchParams.get("clientId")?.trim();
    const year = Number(searchParams.get("year"));
    const month = Number(searchParams.get("month"));
    if (!clientId || !Number.isFinite(year) || !Number.isFinite(month)) {
      return NextResponse.json(
        { error: "Informe clientId, year e month." },
        { status: 400 },
      );
    }
    const resumo = await getResumo(clientId, year, month);
    return NextResponse.json({ resumo });
  } catch (error) {
    return handleApiError(error);
  }
}
