/**
 * POST /api/painel/planejamentos/:id/riscos — criar risco do planejamento.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { createProjectRiskSchema } from "@/lib/planejamentos/validation";
import { createProjectRisk } from "@/lib/planejamentos/planning-lifecycle-repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  try {
    await requireAdmin();
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const parsed = createProjectRiskSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const risk = await createProjectRisk(id, parsed.data);
    return NextResponse.json({ risk }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
