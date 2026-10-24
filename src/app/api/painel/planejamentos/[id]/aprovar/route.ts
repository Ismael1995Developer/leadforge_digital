import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { approveProjectPlan } from "@backend/lib/planejamentos/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * POST /api/painel/planejamentos/[id]/aprovar — "Aprovar planejamento".
 * Ação explícita do usuário (nunca automática); só aceita a partir de
 * IN_REVIEW. Tenant/Space vêm do contexto autenticado, nunca do body — não
 * há body nesta rota.
 */
export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const user = await requireAuth();
    const { id } = await params;
    const plan = await approveProjectPlan(id, user.id);
    return NextResponse.json({ plan });
  } catch (error) {
    return handleApiError(error);
  }
}
