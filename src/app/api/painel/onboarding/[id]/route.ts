import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError, NotFoundError } from "@/lib/api";
import { getOnboarding, updateOnboarding } from "@/lib/onboarding/repository";
import { updateOnboardingSchema } from "@/lib/onboarding/validation";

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

/** PATCH /api/painel/onboarding/[id] — edita as respostas do diagnóstico. */
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const body = await req.json();
    const parsed = updateOnboardingSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const submission = await updateOnboarding(id, parsed.data.answers);
    return NextResponse.json({ submission });
  } catch (error) {
    return handleApiError(error);
  }
}
