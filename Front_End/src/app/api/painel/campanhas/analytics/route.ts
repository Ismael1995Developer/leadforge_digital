import { NextRequest, NextResponse } from "next/server";
import { requireAgencyAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { getAnalyticsDashboard } from "@backend/lib/analytics/repository";
import { analyticsPeriodQuerySchema } from "@backend/lib/analytics/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/painel/campanhas/analytics?clientId&startDate&endDate
 * Dashboard de tráfego do site (Umami) do cliente no período — nunca lança
 * se o Umami estiver indisponível/desconectado, devolve `available:false`
 * (ver `getAnalyticsDashboard`).
 */
export async function GET(req: NextRequest) {
  try {
    await requireAgencyAuth();
    const { searchParams } = new URL(req.url);
    const parsed = analyticsPeriodQuerySchema.safeParse({
      clientId: searchParams.get("clientId") ?? undefined,
      startDate: searchParams.get("startDate") ?? undefined,
      endDate: searchParams.get("endDate") ?? undefined,
    });
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const { clientId, startDate, endDate } = parsed.data;
    const dashboard = await getAnalyticsDashboard(clientId, {
      startAt: new Date(`${startDate}T00:00:00.000Z`).getTime(),
      endAt: new Date(`${endDate}T23:59:59.999Z`).getTime(),
    });
    return NextResponse.json({ dashboard });
  } catch (error) {
    return handleApiError(error);
  }
}
