import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { canReadFinance } from "@backend/lib/financeiro/authz";
import { requireGoalsAdminFor } from "@backend/lib/goals/access";
import { getGoalProgress } from "@backend/lib/goals/progress";
import { goalProgressQuerySchema } from "@backend/lib/goals/validation";
import { getTicketCalendar } from "@backend/lib/tickets/calendar-repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * GET — prévia do progresso da meta (dono/Master nesta fase): meta original e
 * necessária, realizado, projeção, status, ritmo, hoje e semana do mês
 * (`?month=1..12`, padrão o corrente). Só agregados; métrica em R$ exige o
 * Financeiro (D8).
 */
export async function GET(req: NextRequest, { params }: Params) {
  try {
    const { scope } = await requireGoalsAdminFor(req.nextUrl.searchParams);
    const { id } = await params;
    const query = goalProgressQuerySchema.parse(
      Object.fromEntries(req.nextUrl.searchParams),
    );
    const [calendar, finance] = await Promise.all([
      getTicketCalendar(),
      canReadFinance(),
    ]);
    const progress = await getGoalProgress(scope, id, {
      calendar,
      viewer: { canReadFinance: finance },
      month: query.month,
    });
    return NextResponse.json({ progress });
  } catch (error) {
    return handleApiError(error);
  }
}
