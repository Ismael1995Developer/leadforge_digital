/**
 * /api/painel/tickets/[id]/comunicacao — comunicação manual ao solicitante (2E).
 *
 * GET: modelos, variáveis e histórico de envios — qualquer usuário dos Tickets.
 * POST: prévia (`action: "preview"`) e envio (`action: "send"`) — só admin.
 * O corpo nunca escolhe destinatário, CC, remetente ou cabeçalho: o envio vai
 * ao solicitante do chamado pelo evento `ticket.client_response` (NO_CC).
 */

import { NextRequest, NextResponse } from "next/server";
import {
  requireTicketsAdmin,
  requireTicketsUser,
} from "@backend/lib/tickets/scope";
import { handleApiError } from "@backend/lib/api";
import { ticketCommunicationSchema } from "@backend/lib/tickets/validation";
import {
  getTicketCommunication,
  previewTicketCommunication,
  sendTicketCommunication,
} from "@backend/lib/tickets/communication-repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const me = await requireTicketsUser();
    const { id } = await params;
    const data = await getTicketCommunication(id);
    return NextResponse.json({ ...data, canSend: me.role === "admin" });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const me = await requireTicketsAdmin();
    const { id } = await params;
    const parsed = ticketCommunicationSchema.safeParse(
      await req.json().catch(() => ({})),
    );
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const input = parsed.data;
    if (input.action === "preview") {
      return NextResponse.json({
        preview: await previewTicketCommunication(id, input),
      });
    }
    const result = await sendTicketCommunication(id, input, { id: me.id });
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
