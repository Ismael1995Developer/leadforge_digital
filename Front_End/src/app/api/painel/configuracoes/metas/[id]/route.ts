import { NextRequest, NextResponse } from "next/server";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import { requireGoalsAdminFor } from "@backend/lib/goals/access";
import { getGoalWithMonths, updateGoal } from "@backend/lib/goals/repository";
import { goalUpdateSchema } from "@backend/lib/goals/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** GET — a meta com os 12 meses (meta original, travas, snapshots). */
export async function GET(req: NextRequest, { params }: Params) {
  try {
    const { scope, timezone } = await requireGoalsAdminFor(
      req.nextUrl.searchParams,
    );
    const { id } = await params;
    const goal = await getGoalWithMonths(scope, id, { timezone });
    if (!goal) throw new NotFoundError("Meta não encontrada.");
    return NextResponse.json({ goal });
  } catch (error) {
    return handleApiError(error);
  }
}

/**
 * PATCH — nova meta anual, com a `version` lida (trava otimista). Sem DELETE:
 * arquivar é `POST /[id]/arquivar`.
 */
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const { scope, actorId, timezone } = await requireGoalsAdminFor(
      req.nextUrl.searchParams,
    );
    const { id } = await params;
    const input = goalUpdateSchema.parse(await req.json().catch(() => null));
    const goal = await updateGoal(scope, id, input, { actorId, timezone });
    return NextResponse.json({ goal });
  } catch (error) {
    return handleApiError(error);
  }
}
