/**
 * GET /api/painel/clientes/[id]/calendario/planejamento — plano ATUAL do
 * cliente pro ano/mês pedido (ou null) + as quantidades contratadas ativas,
 * se houver. Alimenta o botão "Gerar material", a checagem de conflito antes
 * do wizard abrir e o auto-preenchimento da Etapa 1 do wizard.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError, BadRequestError } from "@backend/lib/api";
import {
  getActiveContractQuotas,
  getCurrentPlan,
} from "@backend/lib/planejamento-editorial/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const year = Number(req.nextUrl.searchParams.get("year"));
    const month = Number(req.nextUrl.searchParams.get("month"));
    if (
      !Number.isInteger(year) ||
      !Number.isInteger(month) ||
      month < 1 ||
      month > 12
    ) {
      throw new BadRequestError("year e month obrigatórios");
    }

    const [plan, contractQuotas] = await Promise.all([
      getCurrentPlan(id, year, month),
      getActiveContractQuotas(id),
    ]);
    return NextResponse.json({ plan, contractQuotas });
  } catch (error) {
    return handleApiError(error);
  }
}
