import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { getOnboardingByDealId } from "@backend/lib/onboarding/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ dealId: string }> };

/**
 * GET /api/painel/onboarding/by-deal/[dealId] — diagnóstico vinculado a um
 * negócio do CRM (se houver). 200 com `submission: null` quando não existe —
 * a maioria dos negócios não vem de um onboarding, então isso não é um erro.
 */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { dealId } = await params;
    const submission = await getOnboardingByDealId(dealId);
    return NextResponse.json({ submission });
  } catch (error) {
    return handleApiError(error);
  }
}
