import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { requireMasterAdmin } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { listAiModels, saveAiModel } from "@backend/lib/saas-ai/catalog";
import { guardMutation } from "../../../assinaturas/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Catálogo de modelos de IA (Feature-027.1). Só Master com 2FA. */
export async function GET() {
  try {
    await requireMasterAdmin();
    return NextResponse.json(
      { models: await listAiModels() },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return handleApiError(error);
  }
}

/** Cria ou atualiza um modelo (provedor + id). A chave do provedor nunca vem aqui. */
export async function PUT(req: NextRequest) {
  try {
    guardMutation(req);
    const me = await requireMasterAdmin();
    const body = await req.json().catch(() => null);
    return NextResponse.json({ model: await saveAiModel(body, me.id) });
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        { error: "Revise os dados do modelo." },
        { status: 400 },
      );
    }
    return handleApiError(error);
  }
}
