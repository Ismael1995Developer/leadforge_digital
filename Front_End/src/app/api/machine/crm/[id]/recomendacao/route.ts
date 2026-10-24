/**
 * GET /api/machine/crm/[id]/recomendacao?space=... — equivalente de máquina
 * de /api/painel/crm/[id]/recomendacao (Fase 11, §20). Sem sessão não há
 * espaço ativo por cookie — o chamador precisa informar via query string.
 * Autenticação por segredo, ver lib/machine-auth.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireMachineAuth } from "@backend/lib/machine-auth";
import { handleApiError, BadRequestError } from "@backend/lib/api";
import { getDealRecommendation } from "@backend/lib/crm/repository";
import { isSpaceId } from "@backend/lib/spaces/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  try {
    requireMachineAuth(req);
    const space = req.nextUrl.searchParams.get("space");
    if (!isSpaceId(space)) {
      throw new BadRequestError("Informe um espaço válido (?space=...).");
    }
    const { id } = await params;
    const recommendation = await getDealRecommendation(id, space);
    return NextResponse.json({ recommendation });
  } catch (error) {
    return handleApiError(error);
  }
}
