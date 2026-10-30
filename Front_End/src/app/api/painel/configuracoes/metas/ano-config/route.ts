import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { requireGoalsAdminFor } from "@backend/lib/goals/access";
import {
  getSpaceGoalYearConfig,
  upsertSpaceGoalYearConfig,
} from "@backend/lib/goals/year-config";
import {
  goalYearConfigQuerySchema,
  goalYearConfigSchema,
} from "@backend/lib/goals/validation";
import { zonedDate } from "@backend/lib/usuarios/classify-hours";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET — início do ano operacional de metas do espaço (?year=AAAA).
 * Default ausente = activeFromMonth 1.
 */
export async function GET(req: NextRequest) {
  try {
    const { scope, timezone } = await requireGoalsAdminFor(
      req.nextUrl.searchParams,
    );
    const query = goalYearConfigQuerySchema.parse(
      Object.fromEntries(req.nextUrl.searchParams),
    );
    const year = query.year ?? zonedDate(new Date(), timezone).year;
    const config = await getSpaceGoalYearConfig(scope, year);
    return NextResponse.json({ config });
  } catch (error) {
    return handleApiError(error);
  }
}

/**
 * PUT — grava activeFromMonth e redistribui metas ativas do ano
 * (meses anteriores → 0; abertos ativos recebem o resto).
 */
export async function PUT(req: NextRequest) {
  try {
    const { scope, actorId, timezone } = await requireGoalsAdminFor(
      req.nextUrl.searchParams,
    );
    const input = goalYearConfigSchema.parse(
      await req.json().catch(() => null),
    );
    const result = await upsertSpaceGoalYearConfig(scope, input, {
      actorId,
      timezone,
    });
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
