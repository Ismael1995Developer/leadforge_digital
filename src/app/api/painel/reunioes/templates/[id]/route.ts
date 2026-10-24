import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  updateTemplate,
  softDeleteTemplate,
} from "@backend/lib/reunioes/repository";
import { templateSchema } from "@backend/lib/reunioes/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** PATCH /api/painel/reunioes/templates/[id] — edita um template customizado. */
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const parsed = templateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const template = await updateTemplate(id, parsed.data);
    return NextResponse.json({ template });
  } catch (error) {
    return handleApiError(error);
  }
}

/** DELETE /api/painel/reunioes/templates/[id] — remove um template customizado. */
export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    await softDeleteTemplate(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
