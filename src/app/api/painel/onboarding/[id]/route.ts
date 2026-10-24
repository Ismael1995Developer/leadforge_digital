import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import { getOnboarding } from "@backend/lib/onboarding/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** GET /api/painel/onboarding/[id] — lê um diagnóstico já preenchido. */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const submission = await getOnboarding(id);
    if (!submission) throw new NotFoundError("Onboarding não encontrado");
    return NextResponse.json({ submission });
  } catch (error) {
    return handleApiError(error);
  }
}
