/**
 * POST /api/painel/planejamentos/[id]/enviar-aprovacao-planejamento
 * Solicita aprovação do planejamento técnico (antes do DEVELOPMENT).
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { requestPlanningApproval } from "@/lib/planejamentos/planning-approval";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(_req: NextRequest, { params }: Params) {
  try {
    // Admin: projeto sem Client é liberado na hora (libera o DEVELOPMENT).
    const user = await requireAdmin();
    const { id } = await params;
    const result = await requestPlanningApproval(id, user.id);
    return NextResponse.json({
      approvalId: result.approvalId,
      emailSent: result.emailSent,
      // Token público NUNCA volta na resposta do painel.
    });
  } catch (error) {
    return handleApiError(error);
  }
}
