import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import {
  getMeeting,
  updateMeeting,
  softDeleteMeeting,
} from "@backend/lib/reunioes/repository";
import { updateMeetingSchema } from "@backend/lib/reunioes/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** GET /api/painel/reunioes/[id] — detalhe de uma reunião. */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const meeting = await getMeeting(id);
    if (!meeting) throw new NotFoundError("Reunião não encontrada");
    return NextResponse.json({ meeting });
  } catch (error) {
    return handleApiError(error);
  }
}

/** PATCH /api/painel/reunioes/[id] — autosave (respostas/itens/notas). */
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const parsed = updateMeetingSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const meeting = await updateMeeting(id, parsed.data);
    return NextResponse.json({ meeting });
  } catch (error) {
    return handleApiError(error);
  }
}

/** DELETE /api/painel/reunioes/[id] — remove (soft delete). */
export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    await softDeleteMeeting(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
