import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { requestMoreWorkOnProjectPlan } from "@backend/lib/planejamentos/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * POST /api/painel/planejamentos/[id]/faltou-algo — devolve o planejamento
 * de IN_REVIEW pra IN_PROGRESS, liberando criação de tarefa nova. NÃO
 * reabre as Tasks já concluídas (regra própria delas, inalterada aqui). Só
 * aceita a partir de IN_REVIEW; sem body.
 */
export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const user = await requireAuth();
    const { id } = await params;
    const plan = await requestMoreWorkOnProjectPlan(id, user.id);
    return NextResponse.json({ plan });
  } catch (error) {
    return handleApiError(error);
  }
}
