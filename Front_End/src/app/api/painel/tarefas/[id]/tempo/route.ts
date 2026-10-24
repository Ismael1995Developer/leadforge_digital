import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { addTrackedSeconds } from "@backend/lib/tarefas/repository";
import { addTimeSchema } from "@backend/lib/tarefas/validation";
import { resolveTimerExecutor } from "@backend/lib/tarefas/executor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * PATCH /api/painel/tarefas/[id]/tempo — LEGADO/DEPRECATED (Fase 8.6).
 *
 * Auditoria: nenhum chamador real no app (nem client nem server) usa esta
 * rota hoje — confirmado por busca no código. Mantida sem apagar (podem
 * existir integrações externas antigas), mas `addTrackedSeconds` agora
 * rejeita `executor: "HUMAN"` (ou omitido, que era o default) com 400 — essa
 * rota não tem NENHUMA das proteções do lançamento manual novo (dono vs.
 * terceiro, Space do executor, sobreposição, justificativa, classificação
 * regular/overtime), então virar um atalho pra burlar
 * `POST /tarefas/[id]/tempo/manual` seria um risco real de segurança.
 * AI/SYSTEM/MONITORING continuam funcionando por aqui (não têm jornada
 * humana nem essas regras).
 *
 * Novo lançamento manual: `POST /api/painel/tarefas/[id]/tempo/manual`.
 */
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
      executor:
        user.via === "api-key"
          ? resolveTimerExecutor(user.via, executor)
          : executor,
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
