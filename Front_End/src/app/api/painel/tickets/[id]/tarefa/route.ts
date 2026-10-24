/**
 * POST /api/painel/tickets/[id]/tarefa — cria Task vinculada ao chamado.
 *
 * - Sem Task ainda (legado): `ensureTicketTask` (idempotente).
 * - Já tem Task: `createAdditionalTicketTask` (trabalho adicional).
 * Admin apenas.
 */

import { NextResponse } from "next/server";
import { requireTicketsAdmin } from "@backend/lib/tickets/scope";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import {
  createAdditionalTicketTask,
  ensureTicketTask,
  getTicket,
} from "@backend/lib/tickets/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(_req: Request, { params }: Params) {
  try {
    const me = await requireTicketsAdmin();
    const { id } = await params;
    const current = await getTicket(id);
    if (!current) throw new NotFoundError("Chamado não encontrado");

    const ticket =
      current.tasks.length === 0 && !current.taskId
        ? await ensureTicketTask(id, me.id)
        : await createAdditionalTicketTask(id, me.id);

    return NextResponse.json({ ticket });
  } catch (error) {
    return handleApiError(error);
  }
}
