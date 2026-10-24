/**
 * POST /api/painel/planejamentos/[id]/enviar-aprovacao-planejamento
 * Solicita aprovação do planejamento técnico (antes do DEVELOPMENT) ao Client.
 * Corpo `{ internalRelease: true }`: libera projeto SEM Client (interno) —
 * nunca é o efeito de um envio comum (decisão do dono, 2026-10-09).
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { requestPlanningApproval } from "@backend/lib/planejamentos/planning-approval";
import { requestPlanningApprovalSchema } from "@backend/lib/planejamentos/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const user = await requireAdmin();
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const parsed = requestPlanningApprovalSchema.safeParse(body ?? {});
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const result = await requestPlanningApproval(id, user.id, {
      internalRelease: parsed.data.internalRelease === true,
    });
    return NextResponse.json({
      approvalId: result.approvalId,
      emailSent: result.emailSent,
      // Token público NUNCA volta na resposta do painel.
    });
  } catch (error) {
    return handleApiError(error);
  }
}
