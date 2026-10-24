/**
 * POST /api/painel/tickets/:id/converter-projeto — encerra o chamado como
 * "convertido em projeto" (`CONVERTED_TO_PROJECT`).
 *
 * Admin dos Tickets apenas, por sessão (nunca chave de agente: muda a
 * cobrança). O projeto de origem precisa já existir. Sem corpo: nenhum valor
 * vem do cliente — taxa, modalidade e competência saem do projeto e das
 * sessões. Idempotente.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireTicketsAdmin } from "@backend/lib/tickets/scope";
import { handleApiError } from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { convertTicketToProject } from "@backend/lib/tickets/closure-repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const me = await requireTicketsAdmin();
    const { id } = await params;
    const result = await convertTicketToProject({
      ticketId: id,
      space: await getActiveSpaceId(),
      actorId: me.id,
    });
    return NextResponse.json({
      ok: true,
      outcome: result.outcome,
      projectPlanId: result.projectPlanId,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
