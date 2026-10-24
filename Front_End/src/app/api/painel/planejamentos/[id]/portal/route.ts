/**
 * PATCH /api/painel/planejamentos/:id/portal — libera ou oculta o projeto no
 * select do portal PÚBLICO de chamados: `{ visible: boolean }`.
 *
 * Admin: decide o que fica exposto para fora (o nome do projeto passa a
 * aparecer para qualquer pessoa com o link do portal). Mesmo liberado, o
 * projeto só aparece em Beta ou garantia válida, e escolhê-lo no formulário
 * gera apenas pedido de vínculo.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { ticketPortalVisibilitySchema } from "@backend/lib/planejamentos/validation";
import { setProjectTicketPortalVisibility } from "@backend/lib/planejamentos/workspace-repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const me = await requireAdmin();
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const parsed = ticketPortalVisibilitySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const portal = await setProjectTicketPortalVisibility(
      id,
      parsed.data.visible,
      me.id,
    );
    return NextResponse.json({ portal });
  } catch (error) {
    return handleApiError(error);
  }
}
