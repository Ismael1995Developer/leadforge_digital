import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { createOnboarding } from "@/lib/onboarding/repository";
import { createOnboardingSchema } from "@/lib/onboarding/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/painel/onboarding — cria o diagnóstico preso a um cliente existente. */
export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth();
    const body = await req.json();
    const parsed = createOnboardingSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const submission = await createOnboarding(parsed.data, user.id);
    return NextResponse.json({ submission }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
