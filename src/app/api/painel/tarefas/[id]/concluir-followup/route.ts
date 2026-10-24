import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { completeDealFollowUp } from "@backend/lib/comercial/follow-up";
import { completeFollowUpSchema } from "@backend/lib/tarefas/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * POST /api/painel/tarefas/[id]/concluir-followup — registra o resultado do
 * follow-up e, se `nextFollowUpAt` vier preenchido, já agenda a próxima
 * tentativa (briefing CRM §10).
 */
export async function POST(req: NextRequest, { params }: Params) {
  try {
    const user = await requireAuth();
    const { id } = await params;
    const parsed = completeFollowUpSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const result = await completeDealFollowUp(id, {
      result: parsed.data.result,
      nextFollowUpAt: parsed.data.nextFollowUpAt
        ? new Date(parsed.data.nextFollowUpAt)
        : undefined,
      nextFollowUpNote: parsed.data.nextFollowUpNote,
      userId: user.id,
    });
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
