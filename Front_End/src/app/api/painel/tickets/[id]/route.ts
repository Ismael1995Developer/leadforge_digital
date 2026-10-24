/**
 * GET/PATCH/DELETE /api/painel/tickets/[id] — detalhe e triagem de um chamado.
 * PATCH altera status/prioridade/notas internas. DELETE é soft delete.
 * Apenas autenticado; escopo pelo espaço ativo (no repositório).
 *
 * Mudar `priority` é reclassificação de SLA (2C, etapa 5, D9): só admin,
 * sempre com motivo (validado pelo Zod). `status`/notas/assunto continuam
 * sem essa exigência — D9 é explícito: `status` "segue sem controle extra".
 */

import { NextRequest, NextResponse } from "next/server";
import { requireTicketsUser } from "@backend/lib/tickets/scope";
import {
  ForbiddenError,
  handleApiError,
  NotFoundError,
} from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { prisma } from "@backend/lib/prisma";
import { sendEmail } from "@backend/lib/email/sender";
import { resolveEmailDispatch } from "@backend/lib/email/resolve-dispatch";
import {
  getTicket,
  logTicketEvent,
  updateTicket,
  softDeleteTicket,
} from "@backend/lib/tickets/repository";
import { updateTicketSchema } from "@backend/lib/tickets/validation";
import { resolveSlaClass } from "@backend/lib/tickets/queue";
import { getTicketForm } from "@backend/lib/tickets/form-config";
import {
  priorityChangedSubject,
  renderPriorityChangedEmail,
} from "@backend/lib/tickets/email";
import { brandedConfig } from "@backend/lib/tickets/opening-email";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireTicketsUser();
    const { id } = await params;
    const ticket = await getTicket(id);
    if (!ticket) throw new NotFoundError("Chamado não encontrado");
    return NextResponse.json({ ticket });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const me = await requireTicketsUser();
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const parsed = updateTicketSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    // D9: só admin altera prioridade. Checado aqui — a ÚNICA leitura de
    // sessão do módulo — e não repetido no repositório, mesmo padrão de
    // `triageTicket`/`decideTicketProjectLink`, que confiam no guard da
    // rota. `status`/notas/assunto continuam liberados para qualquer
    // colaborador com acesso aos Tickets, como sempre.
    if (parsed.data.priority !== undefined && me.role !== "admin") {
      throw new ForbiddenError(
        "Só administrador altera a prioridade de um chamado.",
      );
    }

    const result = await updateTicket(id, parsed.data, me.id);

    // Trilha da reclassificação (D9) — depois do commit, best-effort: falha
    // aqui nunca desfaz a mudança já gravada. Nunca PII: só código do
    // chamado, de/para de prioridade, motivo e o efeito no prazo.
    if (result.priorityChange) {
      const space = await getActiveSpaceId();
      const change = result.priorityChange;
      await logTicketEvent({
        space,
        ticketId: result.ticket.id,
        type: "ticket.priority_changed",
        message: `Prioridade do chamado ${result.ticket.code} alterada de ${change.from} para ${change.to}.`,
        userId: me.id,
        metadata: {
          code: result.ticket.code,
          from: change.from,
          to: change.to,
          reason: change.reason,
          slaClass: change.slaClass,
          slaStartDueAt: change.slaStartDueAt?.toISOString() ?? null,
          calendarUnavailable: change.calendarUnavailable,
        },
      });

      // Aviso ao solicitante quando a CLASSE muda (urgente ↔ padrão, seção
      // 3.7) — best-effort, sem `TicketEmailDelivery` (a garantia de envio
      // é "uma por ação", mesmo padrão dos e-mails de triagem e decisão da
      // 2B, nunca a reserva por CAS: não há botão de reenvio para isto).
      // `slaClass !== null` é o que distingue "o chamado JÁ tem uma classe
      // ativa" de "ainda nem entrou na fila" — reclassificar antes da
      // entrada (etapa 5, situação 1) não gera aviso nenhum, porque não há
      // classe nenhuma para anunciar.
      const slaClassAtual = change.slaClass;
      const classeMudou =
        slaClassAtual !== null &&
        resolveSlaClass(change.from) !== resolveSlaClass(change.to);
      if (classeMudou && slaClassAtual !== null) {
        try {
          const row = await prisma.ticket.findUniqueOrThrow({
            where: { id: result.ticket.id },
          });
          const form = getTicketForm(row.space);
          if (form) {
            const cfg = await brandedConfig(row.space, form, row.projectPlanId);
            const dispatch = await resolveEmailDispatch({
              eventKey: "ticket.priority_changed",
              tenantId: row.tenantId,
              space: row.space,
              to: row.requesterEmail,
              clientId: row.clientId,
            });
            await sendEmail({
              to: row.requesterEmail,
              ...(dispatch.cc.length > 0 ? { cc: dispatch.cc } : {}),
              ...(dispatch.senderProfile
                ? { senderProfile: dispatch.senderProfile }
                : {}),
              subject: priorityChangedSubject(row, cfg),
              html: renderPriorityChangedEmail(row, cfg, {
                slaClass: slaClassAtual,
                slaStartDueAt: change.slaStartDueAt,
              }),
            });
          }
        } catch {
          // Best-effort: a reclassificação já está gravada; uma falha de
          // SMTP aqui nunca desfaz nem vira erro para quem reclassificou.
        }
      }
    }

    return NextResponse.json({ ticket: result.ticket });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    await requireTicketsUser();
    const { id } = await params;
    await softDeleteTicket(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
