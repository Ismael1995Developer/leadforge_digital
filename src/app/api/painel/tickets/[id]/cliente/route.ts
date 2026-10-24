/**
 * GET/PUT /api/painel/tickets/:id/cliente — vínculo do chamado com o Client.
 *
 * GET devolve o que o seletor mostra (Clients ativos do espaço, o vínculo
 * atual, a pré-seleção e a trava do fechamento). Serve à triagem e ao card do
 * chamado já triado.
 *
 * PUT grava o vínculo fora da triagem. Admin apenas, nos dois: o Client
 * decide para quem as horas do chamado são cobradas no fechamento mensal — o
 * mesmo nível da triagem que define a cobrança. O corpo traz só o id; tenant,
 * espaço e status do Client são revalidados no repositório.
 *
 * Trilha é best-effort e depois do commit: falha ao registrar evento nunca
 * desfaz o vínculo.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireTicketsAdmin } from "@backend/lib/tickets/scope";
import { handleApiError } from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { ticketClientLinkSchema } from "@backend/lib/tickets/validation";
import {
  getTicketClientLink,
  setTicketClient,
} from "@backend/lib/tickets/client-link-repository";
import { logTicketEvent } from "@backend/lib/tickets/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireTicketsAdmin();
    const { id } = await params;
    const clientLink = await getTicketClientLink(id);
    return NextResponse.json({ clientLink });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PUT(req: NextRequest, { params }: Params) {
  try {
    const me = await requireTicketsAdmin();
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const parsed = ticketClientLinkSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const { code, change } = await setTicketClient(id, parsed.data.clientId);
    if (change) {
      await logTicketEvent({
        space: await getActiveSpaceId(),
        ticketId: id,
        type: "ticket.client_linked",
        message: `Cliente do chamado ${code} alterado pela equipe.`,
        userId: me.id,
        metadata: {
          code,
          origin: "manual",
          fromClientId: change.fromClientId,
          toClientId: change.toClientId,
        },
      });
    }

    return NextResponse.json({
      changed: Boolean(change),
      clientLink: await getTicketClientLink(id),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
