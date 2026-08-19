import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { createManualTimeEntry } from "@/lib/tarefas/repository";
import { manualTimeEntrySchema } from "@/lib/tarefas/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * POST /api/painel/tarefas/[id]/tempo/manual — lançamento manual de horas
 * HUMAN (Fase 8.6). Endpoint específico, não reaproveita o cronômetro normal
 * nem a rota legada `/tempo`.
 *
 * Corpo aceito: `performedById` (só tem efeito se quem chama for admin —
 * colaborador nunca lança hora de terceiro, mesmo enviando este campo),
 * `startedAt`, `endedAt`, `justification`. Nada mais — duração, classificação
 * (regular/overtime) e Space vêm sempre do backend, nunca do client.
 */
export async function POST(req: NextRequest, { params }: Params) {
  try {
    const me = await requireAuth();
    const { id } = await params;
    const body = await req.json();

    const parsed = manualTimeEntrySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const result = await createManualTimeEntry(id, parsed.data, {
      userId: me.id,
      isAdmin: me.role === "admin",
    });
    return NextResponse.json({ ok: true, ...result }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
