/**
 * GET/PUT /api/painel/tickets/sla — metas de SLA da fila (D1: urgente D+1,
 * padrão D+3) e capacidade de atendimento (D12) — `TicketQueueSettings`.
 *
 * Tabela ISOLADA da Precifica, de propósito (D21, decidido: não ampliar
 * `PricingSettings` — a mesma classe de defeito F2 que a auditoria já
 * apontou nos aprovadores). `requireTicketsOwner`, mesmo guard de
 * `tickets/aprovadores`.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { requireTicketsOwner } from "@backend/lib/tickets/scope";
import {
  getTicketQueueSettings,
  updateTicketQueueSettings,
} from "@backend/lib/tickets/queue-settings";
import { updateTicketQueueSettingsSchema } from "@backend/lib/tickets/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireTicketsOwner();
    const settings = await getTicketQueueSettings();
    return NextResponse.json({ settings });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PUT(req: NextRequest) {
  try {
    await requireTicketsOwner();
    const parsed = updateTicketQueueSettingsSchema.safeParse(
      await req.json().catch(() => ({})),
    );
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const settings = await updateTicketQueueSettings(parsed.data);
    return NextResponse.json({ settings });
  } catch (error) {
    return handleApiError(error);
  }
}
