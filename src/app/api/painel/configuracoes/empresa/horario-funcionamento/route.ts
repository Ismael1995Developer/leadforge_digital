/**
 * GET/PUT /api/painel/configuracoes/empresa/horario-funcionamento — horário
 * de funcionamento da EMPRESA (Tickets 2C, correção arquitetural de
 * 2026-09-21). Referência única do SLA da fila; nunca a janela do aprovador
 * por Space (`TicketApproverConfig`, 2B) nem a jornada por colaborador
 * (`WorkSchedule`).
 *
 * Estende o MESMO registro de `CompanyInfo` (não duplica o cadastro), mas é
 * rota PRÓPRIA — não o PATCH de `/api/painel/configuracoes/empresa`. Guard
 * `requireTicketsOwner`, mais forte que o `requireTenantAdmin` daquele PATCH:
 * checa que o tenant-alvo da sessão É o `leadforge`, não só que a pessoa é
 * admin de ALGUM tenant. Ver `docs/tickets-2c-fila-sla.md`, seção 8, risco
 * "Guard herdado mais fraco que o necessário".
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { requireTicketsOwner } from "@backend/lib/tickets/scope";
import {
  getBusinessHours,
  updateBusinessHours,
} from "@backend/lib/empresa/repository";
import { updateBusinessHoursSchema } from "@backend/lib/empresa/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireTicketsOwner();
    const businessHours = await getBusinessHours();
    return NextResponse.json({ businessHours });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PUT(req: NextRequest) {
  try {
    await requireTicketsOwner();
    const parsed = updateBusinessHoursSchema.safeParse(
      await req.json().catch(() => ({})),
    );
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const businessHours = await updateBusinessHours(parsed.data);
    return NextResponse.json({ businessHours });
  } catch (error) {
    return handleApiError(error);
  }
}
