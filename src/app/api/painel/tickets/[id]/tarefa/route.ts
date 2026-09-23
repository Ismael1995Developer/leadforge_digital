/**
 * POST /api/painel/tickets/[id]/tarefa — cria a Task vinculada de um chamado
 * legado (aberto antes da evolução Ticket→Task, sem `taskId`). Admin apenas.
 * Idempotente: chamar de novo num chamado que já tem tarefa é um no-op (ver
 * lib/tickets/repository.ts:ensureTicketTask — advisory lock, seguro sob
 * concorrência/retry).
 */

import { NextResponse } from "next/server";
import { requireTicketsAdmin } from "@/lib/tickets/scope";
import { handleApiError } from "@/lib/api";
import { ensureTicketTask } from "@/lib/tickets/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(_req: Request, { params }: Params) {
  try {
    const me = await requireTicketsAdmin();
    const { id } = await params;
    const ticket = await ensureTicketTask(id, me.id);
    return NextResponse.json({ ticket });
  } catch (error) {
    return handleApiError(error);
  }
}
