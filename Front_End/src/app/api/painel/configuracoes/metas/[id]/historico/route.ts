import { NextRequest, NextResponse } from "next/server";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import { requireGoalsAdminFor } from "@backend/lib/goals/access";
import { listGoalRevisions } from "@backend/lib/goals/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** GET — revisões da meta (a trilha autoritativa), em ordem cronológica. */
export async function GET(req: NextRequest, { params }: Params) {
  try {
    const { scope } = await requireGoalsAdminFor(req.nextUrl.searchParams);
    const { id } = await params;
    const revisions = await listGoalRevisions(scope, id);
    if (!revisions) throw new NotFoundError("Meta não encontrada.");
    return NextResponse.json({ revisions });
  } catch (error) {
    return handleApiError(error);
  }
}
