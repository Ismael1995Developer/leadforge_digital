/**
 * GET /api/painel/tickets/fila — a fila de atendimento do espaço ativo
 * (2C, etapa 6, `docs/tickets-2c-fila-sla.md`, seções 3.1–3.3 e 3.8).
 *
 * Mesmo guard e mesmo tenant/espaço da lista (`requireTicketsUser`,
 * `getActiveSpaceId()` dentro do repositório) — ver a permissão em
 * `TicketQueueSettings`/`TicketApproverConfig` é OUTRA (`requireTicketsOwner`,
 * rotas próprias, etapa 3). Esta rota só LÊ; nada é gravado.
 */

import { NextResponse } from "next/server";
import { requireTicketsUser } from "@backend/lib/tickets/scope";
import { handleApiError } from "@backend/lib/api";
import { listTicketQueue } from "@backend/lib/tickets/queue-repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireTicketsUser();
    const queue = await listTicketQueue();
    return NextResponse.json(queue);
  } catch (error) {
    return handleApiError(error);
  }
}
