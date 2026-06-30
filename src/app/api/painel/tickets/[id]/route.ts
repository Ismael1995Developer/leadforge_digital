/**
 * GET/PATCH/DELETE /api/painel/tickets/[id] — detalhe e triagem de um chamado.
 * PATCH altera status/prioridade/notas internas. DELETE é soft delete.
 * Apenas autenticado; escopo pelo espaço ativo (no repositório).
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError, NotFoundError } from "@/lib/api";
import {
  getTicket,
  updateTicket,
  softDeleteTicket,
} from "@/lib/tickets/repository";
import { updateTicketSchema } from "@/lib/tickets/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const ticket = await getTicket(id);
    if (!ticket) throw new NotFoundError("Chamado não encontrado");
    return NextResponse.json({ ticket });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const parsed = updateTicketSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const ticket = await updateTicket(id, parsed.data);
    return NextResponse.json({ ticket });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    await softDeleteTicket(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
