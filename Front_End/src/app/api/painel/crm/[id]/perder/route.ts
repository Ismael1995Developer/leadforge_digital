/**
 * POST /api/painel/crm/[id]/perder — PR 8 (item 6): única forma de gravar
 * "Perdido" a partir do painel — `PATCH /api/painel/crm/[id]` e o
 * drag-and-drop (`mover`) bloqueiam essa entrada (ver `entersLost` em
 * lib/crm.updateDeal/moveDeal). Exige `lossReasonId` válido, ativo, do
 * catálogo do mesmo tenant/espaço — validado server-side em
 * lib/crm.markDealLostWithReason.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import { getDeal, markDealLostWithReason } from "@backend/lib/crm/repository";
import { markDealLostSchema } from "@backend/lib/crm/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const user = await requireAuth();
    const { id } = await params;
    const body = await req.json();
    const parsed = markDealLostSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const deal = await getDeal(id);
    if (!deal) throw new NotFoundError("Negócio não encontrado");
    const updated = await markDealLostWithReason(
      deal.id,
      deal.tenantId,
      deal.space,
      parsed.data.lossReasonId,
      user.id,
    );
    return NextResponse.json({ deal: updated });
  } catch (error) {
    return handleApiError(error);
  }
}
