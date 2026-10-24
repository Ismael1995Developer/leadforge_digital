/**
 * GET/PUT /api/painel/tickets/aprovadores — a aprovação externa do espaço.
 *
 * Quem aprova gasto, em quanto tempo, e — o ponto desta rota — SE o espaço
 * exige essa aprovação.
 *
 * `requireTenantAdmin`, não `requireAdmin`: decidir que chamados param à
 * espera de aval é configuração da CONTA, do mesmo nível de precificação e
 * limite de exposição. Admin operacional toca o painel, não muda a regra.
 *
 * A ausência da LINHA é um terceiro estado (ver `resolveApprovalMode`): o
 * espaço nunca configurado segue o comportamento anterior, em que só o
 * limite de exposição decide. Por isso o GET devolve `mode` explicitamente
 * em vez de um booleano — `false` e "nunca configurado" significam coisas
 * diferentes, e a tela precisa saber qual das duas está mostrando.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { BadRequestError, handleApiError } from "@backend/lib/api";
import { requireTicketsOwner } from "@backend/lib/tickets/scope";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getTicketForm } from "@backend/lib/tickets/form-config";
import {
  getApproverConfig,
  saveApproverConfig,
} from "@backend/lib/tickets/approver-config";
import { resolveApprovalMode } from "@backend/lib/tickets/approval-mode";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  requireExternalApproval: z.boolean(),
  primaryEmail: z.string().trim().optional(),
  primaryName: z.string().trim().optional().nullable(),
  secondaryEmail: z.string().trim().optional().nullable(),
  secondaryName: z.string().trim().optional().nullable(),
  responseDeadlineHours: z.number().int().optional(),
  countBusinessHoursOnly: z.boolean().optional(),
  businessDays: z.array(z.number().int()).optional(),
  businessStart: z.string().optional(),
  businessEnd: z.string().optional(),
  timezone: z.string().optional(),
});

/** O espaço tem chamados? Sem formulário, não há o que configurar. */
async function spaceComChamados(): Promise<string> {
  const space = await getActiveSpaceId();
  if (!getTicketForm(space)) {
    throw new BadRequestError("Este espaço não usa o módulo de Chamados.");
  }
  return space;
}

export async function GET() {
  try {
    // O tenant vem do próprio guard, já provado junto da autorização —
    // resolvê-lo de novo abriria espaço para autorizar num tenant e ler noutro.
    const { tenantId } = await requireTicketsOwner();
    const space = await spaceComChamados();
    const config = await getApproverConfig(tenantId, space);

    return NextResponse.json({
      // `LEGACY_EXPOSURE` é o que a tela mostra como "herdado": ninguém
      // escolheu nada neste espaço, e vale o comportamento anterior.
      mode: resolveApprovalMode(config),
      config,
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const me = await requireTicketsOwner();
    const { tenantId } = me;
    const space = await spaceComChamados();

    const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const input = parsed.data;

    // O e-mail omitido no corpo significa "não mexi nesse campo" — o que já
    // estava gravado continua valendo. Isso é o que permite ligar e desligar
    // a exigência sem reenviar o cadastro inteiro do aprovador, e sem perder
    // o endereço de quem aprovava quando alguém desativa por um tempo.
    const atual = await getApproverConfig(tenantId, space);
    const principal = input.primaryEmail?.trim() || atual?.primaryEmail || null;

    // EXIGIR aprovação sem ter para quem mandar deixaria todo chamado
    // faturável parado esperando um e-mail que nunca sai. A validação mora
    // em `validateApproverConfig`; a mensagem aqui é a que o dono da conta
    // consegue agir sobre.
    if (input.requireExternalApproval && !principal?.includes("@")) {
      throw new BadRequestError(
        "Cadastre o e-mail do aprovador principal antes de exigir aprovação externa — sem ele, todo chamado faturável ficaria parado sem ninguém ser avisado.",
      );
    }

    const config = await saveApproverConfig(
      tenantId,
      space,
      { ...input, primaryEmail: principal },
      me.user.id,
    );

    return NextResponse.json({
      mode: resolveApprovalMode({
        requireExternalApproval: input.requireExternalApproval,
      }),
      config,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
