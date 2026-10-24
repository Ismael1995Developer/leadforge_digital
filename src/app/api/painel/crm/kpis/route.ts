import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { getComercialKpis } from "@backend/lib/comercial/kpis";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/painel/crm/kpis?period=YYYY-MM&assigneeId= */
export async function GET(req: NextRequest) {
  try {
    await requireAuth();
    const period = req.nextUrl.searchParams.get("period") ?? undefined;
    const assigneeId = req.nextUrl.searchParams.get("assigneeId") ?? undefined;
    if (period && !/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
      return NextResponse.json(
        { error: "Período inválido (use AAAA-MM)." },
        { status: 400 },
      );
    }
    const kpis = await getComercialKpis({ period, assigneeId });
    return NextResponse.json({ kpis });
  } catch (error) {
    return handleApiError(error);
  }
}
