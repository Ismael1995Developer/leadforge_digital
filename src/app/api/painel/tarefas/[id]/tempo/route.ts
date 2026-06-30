import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { addTrackedSeconds } from "@/lib/tarefas/repository";
import { addTimeSchema } from "@/lib/tarefas/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** PATCH /api/painel/tarefas/[id]/tempo — registra segundos executados (cronômetro). */
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const user = await requireAuth();
    const { id } = await params;
    const body = await req.json();

    const parsed = addTimeSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const { addSeconds, executor, startedAt, endedAt, note, autoStopped } =
      parsed.data;
    const trackedSeconds = await addTrackedSeconds(id, addSeconds, {
      executor,
      startedAt,
      endedAt,
      note,
      autoStopped,
      userId: user.id,
    });
    return NextResponse.json({ ok: true, trackedSeconds });
  } catch (error) {
    return handleApiError(error);
  }
}
