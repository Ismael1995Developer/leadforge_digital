/**
 * GET /api/painel/crm/[id]/recomendacao — recomenda serviços/combos do
 * catálogo por regras a partir do needsProfile já salvo no negócio (§12).
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { getDealRecommendation } from "@backend/lib/crm/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const recommendation = await getDealRecommendation(id);
    return NextResponse.json({ recommendation });
  } catch (error) {
    return handleApiError(error);
  }
}
