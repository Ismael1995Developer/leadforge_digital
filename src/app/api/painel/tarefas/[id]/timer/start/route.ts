import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { startTimerSession } from "@/lib/tarefas/repository";
import { startTimerSchema } from "@/lib/tarefas/validation";
import { resolveTimerExecutor } from "@/lib/tarefas/executor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * POST /api/painel/tarefas/[id]/timer/start — inicia (ou reencontra) a
 * sessão ativa do cronômetro. `startedAt` é sempre gravado pelo relógio do
 * servidor — nunca aceito do corpo da requisição. `userId` vem exclusivamente
 * da sessão autenticada.
 */
export async function POST(req: NextRequest, { params }: Params) {
  try {
    const user = await requireAuth();
    const { id } = await params;
    const body = await req.json().catch(() => ({}));

    const parsed = startTimerSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const result = await startTimerSession(
      id,
      user.id,
      resolveTimerExecutor(user.via, parsed.data.executor),
    );
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return handleApiError(error);
  }
}
