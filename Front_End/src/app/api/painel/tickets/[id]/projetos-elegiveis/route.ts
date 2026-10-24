/**
 * GET /api/painel/tickets/:id/projetos-elegiveis — projetos que podem receber
 * este chamado como CORREÇÃO (Beta em andamento ou garantia válida).
 *
 * Admin apenas: a lista expõe nomes internos de projeto, e escolher o vínculo
 * decide gratuidade. Escopo pelo tenant e espaço ativos (no service).
 *
 * A lista é conveniência de tela, não controle de segurança: a decisão em
 * `vinculo-projeto` revalida elegibilidade, tenant e espaço no backend.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireTicketsAdmin } from "@backend/lib/tickets/scope";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import { getTicket } from "@backend/lib/tickets/repository";
import { listEligibleProjectsForCorrection } from "@backend/lib/tickets/project-link-repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireTicketsAdmin();
    const { id } = await params;
    // O chamado precisa existir NESTE espaço: sem isso a rota listaria
    // projetos para qualquer id, inclusive de outro espaço.
    const ticket = await getTicket(id);
    if (!ticket) throw new NotFoundError("Chamado não encontrado");

    const projects = await listEligibleProjectsForCorrection();
    return NextResponse.json({ projects });
  } catch (error) {
    return handleApiError(error);
  }
}
