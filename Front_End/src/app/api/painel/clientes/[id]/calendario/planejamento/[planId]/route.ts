/**
 * GET /api/painel/clientes/[id]/calendario/planejamento/[planId] — plano +
 * itens completo. Alimenta "abrir existente" e o modal de exportação.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError, ForbiddenError } from "@backend/lib/api";
import { getPlanById } from "@backend/lib/planejamento-editorial/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; planId: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id, planId } = await params;
    const plan = await getPlanById(planId);
    if (plan.clientId !== id)
      throw new ForbiddenError("Planejamento não pertence a este cliente.");
    return NextResponse.json({ plan });
  } catch (error) {
    return handleApiError(error);
  }
}
