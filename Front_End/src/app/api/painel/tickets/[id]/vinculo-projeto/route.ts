/**
 * POST /api/painel/tickets/:id/vinculo-projeto — decisão do responsável sobre
 * o vínculo do chamado com um projeto.
 *
 * Admin apenas. O corpo carrega só INTENÇÃO: aprovar/rejeitar, qual projeto,
 * bug ou melhoria e o motivo. Faturabilidade nunca vem do navegador — o
 * schema recusa `billable`/`billingKind`, e o service deriva a cobrança da
 * etapa do projeto, revalidando tenant, espaço e elegibilidade.
 *
 * Trilha é best-effort e depois do commit: falha ao registrar evento nunca
 * desfaz a decisão.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireTicketsAdmin } from "@backend/lib/tickets/scope";
import { handleApiError } from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { projectLinkDecisionSchema } from "@backend/lib/tickets/validation";
import { decideTicketProjectLink } from "@backend/lib/tickets/project-link-repository";
import {
  isImmediateQueueEntry,
  queueEntryTrailEvent,
} from "@backend/lib/tickets/queue-entry";
import { deliverQueueEnteredEmail } from "@backend/lib/tickets/queue-email";
import { logTicketEvent } from "@backend/lib/tickets/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const me = await requireTicketsAdmin();
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const parsed = projectLinkDecisionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const input = parsed.data;

    const result = await decideTicketProjectLink(
      input.decision === "APPROVE"
        ? {
            ticketId: id,
            decision: "APPROVE",
            projectPlanId: input.projectPlanId,
            workKind: input.workKind,
            reason: input.reason ?? null,
          }
        : { ticketId: id, decision: "REJECT", reason: input.reason },
      me.id,
    );
    const space = await getActiveSpaceId();
    const ticket = result.ticket;

    await logTicketEvent({
      space,
      ticketId: ticket.id,
      type: "ticket.project_link_decided",
      message: `Vínculo do chamado ${ticket.code} com projeto ${input.decision === "APPROVE" ? "aprovado" : "rejeitado"}.`,
      userId: me.id,
      metadata: {
        code: ticket.code,
        decision: input.decision,
        projectPlanId: ticket.projectPlanId,
        projectStageCodeAtLink: ticket.projectStageCodeAtLink,
        workKind: ticket.workKind,
        billingKind: ticket.billingKind,
        complementaryHoursRequired: ticket.complementaryHoursRequired,
      },
    });
    // Entrada na fila (2C, etapa 4), quando o vínculo aprovado é o que
    // acabou de liberar o chamado. Depois do commit e best-effort.
    const filaEvento = queueEntryTrailEvent(result.queueEntry, ticket);
    if (filaEvento) {
      await logTicketEvent({
        space,
        ticketId: ticket.id,
        userId: me.id,
        ...filaEvento,
      });
    }
    // Aviso QUEUE_ENTERED ao solicitante (2C, etapa 7, D14) — só na entrada
    // imediata. Best-effort, mesmo padrão das outras duas rotas.
    if (isImmediateQueueEntry(result.queueEntry, new Date())) {
      await deliverQueueEnteredEmail(ticket.id).catch(() => {});
    }
    if (result.supersededApproval) {
      const superseded = result.supersededApproval;
      const cobertura =
        ticket.billingKind === "NON_BILLABLE_WARRANTY" ? "garantia" : "projeto";
      // Evento NOVO por cima do histórico: a resposta do solicitante (se
      // houve) continua registrada como foi — este registro só diz que a
      // cobrança a que ela se referia deixou de existir.
      const resposta =
        superseded.clientDecision === "REJECTED"
          ? " A recusa do solicitante continua registrada."
          : superseded.clientDecision === "APPROVED"
            ? " A aprovação do solicitante continua registrada."
            : "";
      await logTicketEvent({
        space,
        ticketId: ticket.id,
        type: "ticket.approval_superseded",
        message: `Cobrança do chamado ${ticket.code} superada após classificação como bug de ${cobertura}.${resposta}`,
        userId: me.id,
        metadata: {
          code: ticket.code,
          billingKind: ticket.billingKind,
          estimatedAmountCents: superseded.estimatedAmountCents,
          approvalRequestedAt: superseded.approvalRequestedAt,
          supersededTokens: superseded.supersededTokens,
          supersededAnsweredTokens: superseded.supersededAnsweredTokens,
          clientDecision: superseded.clientDecision,
          executionReleased: superseded.executionReleased,
        },
      });
    }

    return NextResponse.json({
      ticket,
      reserve: result.reserve,
      overflowMinutes: result.overflowMinutes,
      supersededApproval: result.supersededApproval,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
