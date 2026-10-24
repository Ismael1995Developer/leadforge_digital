/**
 * DELETE /api/painel/configuracoes/empresa/horario-funcionamento/excecoes/:id
 *
 * Remoção FÍSICA, de propósito (ver comentário do model
 * `CompanyCalendarException` em `Back_end/database/schema.prisma`) — um prazo já
 * congelado (`Ticket.slaStartDueAt`, a partir da etapa 4) é snapshot e não
 * recalcula ao excluir uma exceção depois.
 */

import { NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { requireTicketsOwner } from "@backend/lib/tickets/scope";
import { deleteCalendarException } from "@backend/lib/empresa/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE(
  _req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  try {
    await requireTicketsOwner();
    const { id } = await ctx.params;
    await deleteCalendarException(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
