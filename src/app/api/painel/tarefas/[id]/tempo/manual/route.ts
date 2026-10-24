import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { ForbiddenError } from "@backend/lib/api-errors";
import { createManualTimeEntry } from "@backend/lib/tarefas/repository";
import { manualTimeEntrySchema } from "@backend/lib/tarefas/validation";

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
    // Lançamento manual é hora HUMANA justificada por uma pessoa; agente de
    // IA registra tempo pelo cronômetro (executor AI, definido no servidor).
    if (me.via === "api-key") {
      throw new ForbiddenError(
        "Chave de agente não lança hora manual — use o cronômetro.",
      );
    }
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
