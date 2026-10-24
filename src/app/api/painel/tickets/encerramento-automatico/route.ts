/**
 * GET/PUT /api/painel/tickets/encerramento-automatico — configuração POR
 * SPACE do encerramento automático de chamados que aguardam a confirmação
 * do cliente (ativar, prazo, horas úteis/corridas, lembrete).
 *
 * Mesma guarda do e-mail de novos chamados: `requireTicketsOwner` (decidir
 * isto é configuração da CONTA; chave de agente nunca chega aqui). O tenant
 * vem do próprio guard; o espaço é o ativo, e só espaço com Chamados. Nada de
 * tenant no corpo.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { BadRequestError, handleApiError } from "@backend/lib/api";
import { requireTicketsOwner } from "@backend/lib/tickets/scope";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getTicketForm } from "@backend/lib/tickets/form-config";
import {
  getClosureAutoConfig,
  saveClosureAutoConfig,
} from "@backend/lib/tickets/closure-auto-config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z
  .object({
    enabled: z.boolean().optional(),
    windowHours: z.number().int().optional(),
    businessHoursOnly: z.boolean().optional(),
    reminderEnabled: z.boolean().optional(),
  })
  .strict();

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
    return NextResponse.json(await getClosureAutoConfig(tenantId, space));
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
    const config = await saveClosureAutoConfig(
      me.tenantId,
      space,
      parsed.data,
      me.user.id,
    );
    return NextResponse.json(config);
  } catch (error) {
    return handleApiError(error);
  }
}
