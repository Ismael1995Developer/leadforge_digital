/**
 * POST /api/painel/planejamentos/:id/cancelar — cancela o projeto. Admin.
 *
 * Rota fina sobre `cancelProjectPlan`: motivo obrigatório (aqui e no
 * service), tarefas planejadas abertas canceladas junto e trilha gravada.
 * Projeto concluído ou já cancelado responde 409.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { cancelProjectPlan } from "@backend/lib/planejamentos/repository";
import { cancelProjectSchema } from "@backend/lib/planejamentos/validation";
import { requireProjectWorkspaceSpace } from "@backend/lib/planejamentos/workspace-repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const me = await requireAdmin();
    await requireProjectWorkspaceSpace();
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const parsed = cancelProjectSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ?? "Dados inválidos para cancelar.",
          issues: parsed.error.issues,
        },
        { status: 400 },
      );
    }
    const result = await cancelProjectPlan(id, parsed.data.reason, me.id);
    return NextResponse.json({
      cancelledAt: result.cancelledAt.toISOString(),
      cancelledTaskCount: result.cancelledTaskCount,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
