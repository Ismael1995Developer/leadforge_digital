import { NextRequest, NextResponse } from "next/server";
import { requireMasterAdmin } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { setLaborCostRate } from "@backend/lib/jornada/finance/repository";
import { setLaborCostRateSchema } from "@backend/lib/jornada/finance/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/painel/jornada/financeiro/custo-hora — define o custo/hora
 * interno vigente de um colaborador a partir de hoje/de uma data futura.
 * Administrador Master apenas (Fase 9.3B hardening) — custo/hora é o dado
 * mais sensível do módulo (remuneração real do colaborador), um admin comum
 * (não-master) recebe 403. Nunca edita uma vigência encerrada — sempre fecha
 * a atual e abre uma nova (ver lib/jornada/finance/repository.ts:setLaborCostRate).
 */
export async function POST(req: NextRequest) {
  try {
    const me = await requireMasterAdmin();
    const body = await req.json();
    const parsed = setLaborCostRateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    // Space vem do contexto autenticado — nunca aceito do body.
    const space = await getActiveSpaceId();
    const rate = await setLaborCostRate({ ...parsed.data, space }, me.id);
    return NextResponse.json({ rate });
  } catch (error) {
    return handleApiError(error);
  }
}
