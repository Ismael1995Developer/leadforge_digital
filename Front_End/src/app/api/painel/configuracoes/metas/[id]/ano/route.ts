import { NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { canReadFinance } from "@backend/lib/financeiro/authz";
import { requireGoalsAdmin } from "@backend/lib/goals/access";
import { getGoalYearView } from "@backend/lib/goals/year";
import { getTicketCalendar } from "@backend/lib/tickets/calendar-repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * GET — visão anual da meta (GOALS.7): 12 meses com snapshot/live, acumulados
 * e média necessária nos restantes. Só agregados; dono/Master nesta fase.
 */
export async function GET(_req: Request, { params }: Params) {
  try {
    const { scope } = await requireGoalsAdmin();
    const { id } = await params;
    const [calendar, finance] = await Promise.all([
      getTicketCalendar(),
      canReadFinance(),
    ]);
    const year = await getGoalYearView(scope, id, {
      calendar,
      viewer: { canReadFinance: finance },
    });
    return NextResponse.json({ year });
  } catch (error) {
    return handleApiError(error);
  }
}
