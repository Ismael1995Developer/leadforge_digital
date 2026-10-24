/**
 * PATCH /api/painel/planejamentos/:id/planejamento — definição BACKLOG /
 * planejamento técnico. Mudança material sobe planningRevision.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { updatePlanningDefinitionSchema } from "@backend/lib/planejamentos/validation";
import { updatePlanningDefinition } from "@backend/lib/planejamentos/planning-lifecycle-repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    await requireAdmin();
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const parsed = updatePlanningDefinitionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const result = await updatePlanningDefinition(id, parsed.data);
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
