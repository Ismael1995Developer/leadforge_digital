/**
 * DELETE /api/painel/planejamentos/:id/dependencias/:dependencyId
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { deleteProjectDependency } from "@/lib/planejamentos/planning-lifecycle-repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; dependencyId: string }> };

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    await requireAdmin();
    const { id, dependencyId } = await params;
    await deleteProjectDependency(id, dependencyId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
