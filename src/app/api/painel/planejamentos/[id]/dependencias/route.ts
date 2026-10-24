/**
 * POST /api/painel/planejamentos/:id/dependencias
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { createProjectDependencySchema } from "@backend/lib/planejamentos/validation";
import { createProjectDependency } from "@backend/lib/planejamentos/planning-lifecycle-repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  try {
    await requireAdmin();
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const parsed = createProjectDependencySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const dependency = await createProjectDependency(id, parsed.data);
    return NextResponse.json({ dependency }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
