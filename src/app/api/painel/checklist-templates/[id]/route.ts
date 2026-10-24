import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  updateChecklistTemplate,
  softDeleteChecklistTemplate,
} from "@backend/lib/checklist-templates/repository";
import { updateChecklistTemplateSchema } from "@backend/lib/checklist-templates/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** PATCH /api/painel/checklist-templates/[id] — edita ou ativa/desativa. */
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const parsed = updateChecklistTemplateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const template = await updateChecklistTemplate(id, parsed.data);
    return NextResponse.json({ template });
  } catch (error) {
    return handleApiError(error);
  }
}

/** DELETE /api/painel/checklist-templates/[id] — apaga um modelo customizado
 *  (soft delete; built-ins não têm id de banco, então não podem ser apagados). */
export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    await softDeleteChecklistTemplate(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
