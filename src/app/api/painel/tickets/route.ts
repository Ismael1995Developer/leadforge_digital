/**
 * GET /api/painel/tickets — lista os chamados do espaço ativo + estatísticas.
 * Filtros opcionais: ?status=OPEN&q=texto. Apenas autenticado.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireTicketsUser } from "@backend/lib/tickets/scope";
import { handleApiError } from "@backend/lib/api";
import { listTickets, getTicketStats } from "@backend/lib/tickets/repository";
import { TICKET_STATUSES, type TicketStatus } from "@backend/lib/tickets/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireTicketsUser();
    const sp = req.nextUrl.searchParams;
    const statusParam = sp.get("status");
    const status = TICKET_STATUSES.includes(statusParam as TicketStatus)
      ? (statusParam as TicketStatus)
      : undefined;
    const q = sp.get("q")?.trim() || undefined;

    const [tickets, stats] = await Promise.all([
      listTickets({ status, q }),
      getTicketStats(),
    ]);
    return NextResponse.json({ tickets, stats });
  } catch (error) {
    return handleApiError(error);
  }
}
