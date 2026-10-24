/**
 * GET/PUT /api/painel/tickets/avisos — para onde vai o aviso de novo chamado.
 *
 * Separado de `/aprovadores` de propósito (ver `TicketNotificationConfig`):
 * quem recebe o aviso de abertura tria; quem aprova autoriza gasto.
 *
 * `requireTenantAdmin`, como a configuração dos aprovadores: decidir quem
 * recebe os chamados da conta é configuração da CONTA. Admin operacional e
 * colaborador tocam o painel, mas não mudam para onde os chamados vão.
 *
 * O tenant vem do próprio guard, já provado junto da autorização — resolvê-lo
 * de novo abriria espaço para autorizar num tenant e gravar noutro.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { BadRequestError, handleApiError } from "@backend/lib/api";
import { requireTicketsOwner } from "@backend/lib/tickets/scope";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getTicketForm } from "@backend/lib/tickets/form-config";
import {
  getTicketNotificationConfig,
  saveTicketNotificationConfig,
} from "@backend/lib/tickets/notification-config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Só o formato. A regra (um endereço, sem lista, sem newline) é do módulo. */
const bodySchema = z.object({
  newTicketEmail: z.string().max(300).nullable().optional(),
});

async function spaceComChamados(): Promise<string> {
  const space = await getActiveSpaceId();
  if (!getTicketForm(space)) {
    throw new BadRequestError("Este espaço não usa o módulo de Chamados.");
  }
  return space;
}

export async function GET() {
  try {
    const { tenantId } = await requireTicketsOwner();
    const space = await spaceComChamados();
    const config = await getTicketNotificationConfig(tenantId, space);
    return NextResponse.json({
      newTicketEmail: config?.newTicketEmail ?? null,
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const me = await requireTicketsOwner();
    const space = await spaceComChamados();

    const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: "Dados inválidos." }, { status: 400 });
    }

    const config = await saveTicketNotificationConfig(
      me.tenantId,
      space,
      { newTicketEmail: parsed.data.newTicketEmail },
      me.user.id,
    );
    return NextResponse.json({ newTicketEmail: config.newTicketEmail });
  } catch (error) {
    return handleApiError(error);
  }
}
