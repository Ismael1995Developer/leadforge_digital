import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { requireGoalsAdminFor } from "@backend/lib/goals/access";
import { archiveGoal } from "@backend/lib/goals/repository";
import { goalArchiveSchema } from "@backend/lib/goals/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** POST — arquiva a meta (nunca apaga): meses e revisões continuam. */
export async function POST(req: NextRequest, { params }: Params) {
  try {
    const { scope, actorId, timezone } = await requireGoalsAdminFor(
      req.nextUrl.searchParams,
    );
    const { id } = await params;
    const input = goalArchiveSchema.parse(await req.json().catch(() => null));
    const goal = await archiveGoal(scope, id, input, { actorId, timezone });
    return NextResponse.json({ goal });
  } catch (error) {
    return handleApiError(error);
  }
}
