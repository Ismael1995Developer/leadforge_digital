/**
 * GET .../[planId]/documento/logo-status — indica se o cliente/LeadForge têm
 * logo cadastrado, sem devolver bytes. Usado pelo modal "Gerar material para
 * o cliente" pra avisar o usuário antes de gerar o PDF (ver
 * `ExportarMaterialModal.tsx`).
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError, ForbiddenError } from "@backend/lib/api";
import { getPlanById } from "@backend/lib/planejamento-editorial/repository";
import { getPdfLogoStatus } from "@backend/lib/planejamento-editorial/pdf-assets";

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

    const status = await getPdfLogoStatus(id);
    return NextResponse.json(status);
  } catch (error) {
    return handleApiError(error);
  }
}
