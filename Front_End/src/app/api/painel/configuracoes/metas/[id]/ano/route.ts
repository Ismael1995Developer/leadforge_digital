import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { canReadFinance } from "@backend/lib/financeiro/authz";
import { requireGoalsAdminFor } from "@backend/lib/goals/access";
import { aggregateGoalPeriod } from "@backend/lib/goals/period";
import { goalYearViewQuerySchema } from "@backend/lib/goals/validation";
import { getGoalYearView } from "@backend/lib/goals/year";
import { getTicketCalendar } from "@backend/lib/tickets/calendar-repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * GET — visão anual da meta (GOALS.7), com recorte opcional
 * `?period=year|quarter|quadrimester&index=1..n`. Só agregados; dono/Master.
 */
export async function GET(req: NextRequest, { params }: Params) {
  try {
    const { scope } = await requireGoalsAdminFor(req.nextUrl.searchParams);
    const { id } = await params;
    const query = goalYearViewQuerySchema.parse(
      Object.fromEntries(req.nextUrl.searchParams),
    );
    const period = query.period ?? "year";
    const index = query.index ?? 1;
    const [calendar, finance] = await Promise.all([
      getTicketCalendar(),
      canReadFinance(),
    ]);
    const year = await getGoalYearView(scope, id, {
      calendar,
      viewer: { canReadFinance: finance },
    });
    if (period === "year") {
      return NextResponse.json({ year });
    }
    const periodView = aggregateGoalPeriod(year, period, index);
    return NextResponse.json({ year, period: periodView });
  } catch (error) {
    return handleApiError(error);
  }
}
