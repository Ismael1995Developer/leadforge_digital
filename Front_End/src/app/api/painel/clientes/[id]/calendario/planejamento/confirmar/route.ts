/**
 * POST /api/painel/clientes/[id]/calendario/planejamento/confirmar — grava o
 * plano + itens em uma transação (ver repository.ts) e cria os ContentPost
 * correspondentes no calendário. Concorrência (outro salvamento no meio da
 * revisão) vira 409.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { confirmPlanTransaction } from "@backend/lib/planejamento-editorial/repository";
import { confirmPlanSchema } from "@backend/lib/planejamento-editorial/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const user = await requireAuth();
    const { id } = await params;

    const parsed = confirmPlanSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const result = await confirmPlanTransaction(id, parsed.data, user.id);
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
