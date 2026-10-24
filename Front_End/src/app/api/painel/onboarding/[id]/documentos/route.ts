import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { addOnboardingDocument } from "@backend/lib/onboarding/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** POST /api/painel/onboarding/[id]/documentos — upload (multipart) de logotipo/materiais. */
export async function POST(req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;

    const form = await req.formData();
    const file = form.get("file");
    const kind = String(form.get("kind") || "");

    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Arquivo ausente." }, { status: 400 });
    }

    const document = await addOnboardingDocument(id, file, kind);
    return NextResponse.json({ document }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
