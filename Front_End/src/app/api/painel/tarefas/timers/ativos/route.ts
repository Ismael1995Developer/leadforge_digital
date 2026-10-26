import { NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { listActiveSessions } from "@backend/lib/tarefas/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/painel/tarefas/timers/ativos — sessões de cronômetro ativas do
 * espaço atual (qualquer colaborador + IA/sistema). Consumida no dock e na
 * recuperação ao abrir/recarregar o painel. HUMAN de terceiros aparece, mas
 * só o dono encerra (regra em `stopTimerSession`).
 */
export async function GET() {
  try {
    await requireAuth();
    const sessions = await listActiveSessions();
    return NextResponse.json({ sessions });
  } catch (error) {
    return handleApiError(error);
  }
}
