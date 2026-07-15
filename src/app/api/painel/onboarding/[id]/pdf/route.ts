import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError, NotFoundError } from "@/lib/api";
import { getOnboarding } from "@/lib/onboarding/repository";
import { generateOnboardingPdf } from "@/lib/onboarding/pdf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** GET /api/painel/onboarding/[id]/pdf — diagnóstico completo em PDF. */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const submission = await getOnboarding(id);
    if (!submission) throw new NotFoundError("Onboarding não encontrado");

    const bytes = await generateOnboardingPdf(submission);
    const safe = (submission.clientName || "cliente")
      .normalize("NFKD")
      .replace(/[^\w.-]+/g, "_")
      .slice(0, 60);

    return new NextResponse(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="onboarding-${safe}.pdf"`,
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
