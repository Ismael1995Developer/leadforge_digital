import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { updateTimeEntry } from "@backend/lib/tarefas/repository";
import { editTimeEntrySchema } from "@backend/lib/tarefas/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * PATCH /api/painel/jornada/entry/[id] — corrige uma sessão de cronômetro
 * (novo intervalo + motivo). Colaborador só edita as próprias; admin, todas.
 */
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const me = await requireAuth();
    const { id } = await params;
    const body = await req.json();

    const parsed = editTimeEntrySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    await updateTimeEntry(id, parsed.data, {
      userId: me.id,
      isAdmin: me.role === "admin",
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
