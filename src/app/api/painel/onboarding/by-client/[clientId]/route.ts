import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { getOnboardingByClientId } from "@/lib/onboarding/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ clientId: string }> };

/**
 * GET /api/painel/onboarding/by-client/[clientId] — diagnóstico do cliente (o
 * mais recente), usado na aba Onboarding da ficha. 200 com `submission: null`
 * quando o cliente ainda não tem onboarding — não é erro.
 */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { clientId } = await params;
    const submission = await getOnboardingByClientId(clientId);
    return NextResponse.json({ submission });
  } catch (error) {
    return handleApiError(error);
  }
}
