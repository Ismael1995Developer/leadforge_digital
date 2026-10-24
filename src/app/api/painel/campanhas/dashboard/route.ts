import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { getDashboard } from "@backend/lib/campanhas/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/painel/campanhas/dashboard?clientId&year&month
 * Panorama do mês (financeiro, KPIs, semáforo e recortes) — base do
 * Dashboard de Tráfego e do Relatório.
 */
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
    const dashboard = await getDashboard(clientId, year, month);
    return NextResponse.json({ dashboard });
  } catch (error) {
    return handleApiError(error);
  }
}
