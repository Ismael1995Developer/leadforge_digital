import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { requireGoalsAdminFor } from "@backend/lib/goals/access";
import {
  availableGoalMetricsInScope,
  GOAL_METRIC_META,
} from "@backend/lib/goals/metrics-meta";
import { createGoal, listGoals } from "@backend/lib/goals/repository";
import {
  goalCreateSchema,
  goalListQuerySchema,
} from "@backend/lib/goals/validation";
import { getSpaceGoalYearConfig } from "@backend/lib/goals/year-config";
import { zonedDate } from "@backend/lib/usuarios/classify-hours";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/painel/configuracoes/metas?year=AAAA&includeArchived=true (dono/Master).
 * Além das metas, devolve as métricas que o espaço oferece (pelos módulos
 * dele) e o ano corrente no fuso da empresa — a tela não decide nenhum dos dois.
 */
export async function GET(req: NextRequest) {
  try {
    const { scope, timezone } = await requireGoalsAdminFor(
      req.nextUrl.searchParams,
    );
    const query = goalListQuerySchema.parse(
      Object.fromEntries(req.nextUrl.searchParams),
    );
    const currentYear = zonedDate(new Date(), timezone).year;
    const configYear = query.year ?? currentYear;
    const [goals, yearConfig] = await Promise.all([
      listGoals(scope, {
        year: query.year,
        includeArchived: query.includeArchived === "true",
      }),
      getSpaceGoalYearConfig(scope, configYear),
    ]);
    const metrics = availableGoalMetricsInScope(scope.space).map((metric) => ({
      metric,
      label: GOAL_METRIC_META[metric].label,
      unit: GOAL_METRIC_META[metric].unit,
      dayType: GOAL_METRIC_META[metric].dayType,
    }));
    return NextResponse.json({
      goals,
      metrics,
      currentYear,
      timeZone: timezone,
      yearConfig,
    });
  } catch (error) {
    return handleApiError(error);
  }
}

/** POST — cria a meta anual com as 12 metas mensais e a revisão CREATED. */
export async function POST(req: NextRequest) {
  try {
    const { scope, actorId, timezone } = await requireGoalsAdminFor(
      req.nextUrl.searchParams,
    );
    const input = goalCreateSchema.parse(await req.json().catch(() => null));
    const goal = await createGoal(scope, input, { actorId, timezone });
    return NextResponse.json({ goal }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
