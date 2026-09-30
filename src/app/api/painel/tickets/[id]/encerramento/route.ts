/**
 * POST /api/painel/tickets/:id/encerramento — decisão do gestor sobre o
 * encerramento (2D): confirmar a reabertura pedida numa contestação, ou
 * encerrar com justificativa obrigatória.
 *
 * Admin dos Tickets apenas. Escopo (tenant + espaço ativo) e regras são do
 * repositório; o aviso ao solicitante sai depois do commit, best-effort.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireTicketsAdmin } from "@/lib/tickets/scope";
import { handleApiError } from "@/lib/api";
import { getActiveSpaceId } from "@/lib/spaces/server";
import { closureManagerDecisionSchema } from "@/lib/tickets/validation";
import { decideClosureAsManager } from "@/lib/tickets/closure-repository";
import { sendClosureCompletedEmail } from "@/lib/tickets/closure-notify";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const me = await requireTicketsAdmin();
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const parsed = closureManagerDecisionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const result = await decideClosureAsManager({
      ticketId: id,
      space: await getActiveSpaceId(),
      decision: parsed.data.decision,
      justification: parsed.data.justification ?? null,
      actorId: me.id,
    });

    if (result.outcome === "CLOSED") {
      await sendClosureCompletedEmail(result.cycleId);
    }

    return NextResponse.json({ ok: true, outcome: result.outcome });
  } catch (error) {
    return handleApiError(error);
  }
}
