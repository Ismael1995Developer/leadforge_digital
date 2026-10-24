/**
 * GET /api/painel/tickets/[id]/historico — timeline do chamado (2E).
 *
 * Quem tem acesso aos Tickets lê a parte operacional; valores em dinheiro só
 * aparecem para quem tem Financeiro/read no espaço. `?view=requester` devolve
 * a projeção do solicitante (o que ele pode ver), sempre sem Financeiro.
 * Escopo (tenant + espaço ativo) no repositório: id de outro espaço é 404.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireTicketsUser } from "@backend/lib/tickets/scope";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import { canReadFinance } from "@backend/lib/financeiro/authz";
import {
  getRequesterTicketTimeline,
  getTicketTimeline,
} from "@backend/lib/tickets/timeline-repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  try {
    await requireTicketsUser();
    const { id } = await params;

    if (req.nextUrl.searchParams.get("view") === "requester") {
      const items = await getRequesterTicketTimeline(id);
      if (!items) throw new NotFoundError("Chamado não encontrado");
      return NextResponse.json({ items, view: "requester" });
    }

    const canSeeFinance = await canReadFinance();
    const result = await getTicketTimeline(id, { canSeeFinance });
    if (!result) throw new NotFoundError("Chamado não encontrado");
    return NextResponse.json({ ...result, view: "team", canSeeFinance });
  } catch (error) {
    return handleApiError(error);
  }
}
