import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { stopTimerSession } from "@backend/lib/tarefas/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * POST /api/painel/tarefas/[id]/timer/stop — encerra a sessão ativa (se
 * houver) usando o relógio do servidor pra calcular a duração. Idempotente:
 * chamar de novo sem sessão ativa não lança erro nem duplica segundos.
 * `userId` vem só da sessão autenticada — usado pela checagem de posse
 * (HUMAN só encerra a própria sessão) dentro do repositório.
 */
export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const user = await requireAuth();
    const { id } = await params;
    const result = await stopTimerSession(id, user.id);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return handleApiError(error);
  }
}
