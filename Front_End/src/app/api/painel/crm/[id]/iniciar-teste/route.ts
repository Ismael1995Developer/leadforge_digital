/**
 * POST /api/painel/crm/[id]/iniciar-teste — inicia o teste grátis de um
 * negócio convertido em Aquisição Digital (etapa "Checkout iniciado"). Dias,
 * datas e pacote saem do servidor; o corpo não é lido. Duplo clique: 409.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { startTrialForAcquisitionDeal } from "@backend/lib/crm/acquisition-conversion";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const user = await requireAuth();
    const { id } = await params;
    const trial = await startTrialForAcquisitionDeal({
      dealId: id,
      userId: user.id,
    });
    return NextResponse.json({ trial });
  } catch (error) {
    return handleApiError(error);
  }
}
