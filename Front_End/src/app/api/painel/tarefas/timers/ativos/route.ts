import { NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { listActiveSessions } from "@backend/lib/tarefas/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/painel/tarefas/timers/ativos — sessões de cronômetro ativas do
 * usuário logado no espaço atual. Consumida na abertura/reload do painel pra
 * reconstruir o cronômetro visual (fechar a aba ou trocar de dispositivo não
 * perde mais o timer em andamento).
 */
export async function GET() {
  try {
    const user = await requireAuth();
    const sessions = await listActiveSessions(user.id);
    return NextResponse.json({ sessions });
  } catch (error) {
    return handleApiError(error);
  }
}
