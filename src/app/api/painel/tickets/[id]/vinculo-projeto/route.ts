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
import { requireAdmin } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { getActiveSpaceId } from "@/lib/spaces/server";
import { projectLinkDecisionSchema } from "@/lib/tickets/validation";
import { decideTicketProjectLink } from "@/lib/tickets/project-link-repository";
import { logTicketEvent } from "@/lib/tickets/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const me = await requireAdmin();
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
    if (result.supersededApproval) {
      await logTicketEvent({
        space,
        ticketId: ticket.id,
        type: "ticket.approval_superseded",
        message: `Pedido de aprovação do chamado ${ticket.code} superado: o vínculo com projeto tornou a correção gratuita.`,
        userId: me.id,
        metadata: {
          code: ticket.code,
          billingKind: ticket.billingKind,
          estimatedAmountCents: result.supersededApproval.estimatedAmountCents,
          approvalRequestedAt: result.supersededApproval.approvalRequestedAt,
          supersededTokens: result.supersededApproval.supersededTokens,
          executionReleased: result.supersededApproval.executionReleased,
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
