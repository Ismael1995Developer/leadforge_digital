/**
 * POST /api/painel/tickets/:id/triagem — conclui a triagem do chamado.
 *
 * Congela valor/hora e estimativa, calcula a exposição aberta e decide se a
 * execução precisa de aval. Só DEPOIS do commit envia os e-mails:
 *
 * - sem aprovador cadastrado, UM e-mail ao solicitante (com os botões, se
 *   houver aval a dar) — o comportamento de sempre;
 * - com aprovador cadastrado, o pedido vai ao APROVADOR e o solicitante
 *   recebe uma cópia informativa, sem botões e sem anunciar liberação.
 *
 * O e-mail é best-effort: uma falha de SMTP não pode desfazer uma triagem já
 * gravada. A consequência de falhar fica visível na resposta (`emailSent`),
 * para a tela poder avisar em vez de fingir que saiu.
 *
 * Admin apenas (GET e POST). Concluir a triagem decide prioridade,
 * estimativa, valor/hora congelado, faturabilidade, exposição e se o
 * solicitante precisa aprovar cobrança — o mesmo nível das configurações de
 * precificação e do faturável (`requireAdmin`). A prévia do GET expõe valor/
 * hora e exposição do espaço, então segue a mesma regra. O modelo do projeto
 * tem só admin × colaborador; não há permissão mais fina a reaproveitar.
 * Tenant e espaço continuam validados no repositório.
 */

import { NextRequest, NextResponse } from "next/server";
import {
  requireTicketsAdmin,
  TICKETS_TENANT_ID,
} from "@backend/lib/tickets/scope";
import { handleApiError } from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { sendEmail } from "@backend/lib/email";
import { resolveEmailDispatch } from "@backend/lib/email/resolve-dispatch";
import { prisma } from "@backend/lib/prisma";
import { triageTicketSchema } from "@backend/lib/tickets/validation";
import {
  triageTicket,
  logTicketEvent,
  openTicketExposureCents,
  resolveTicketHourlyRateCents,
} from "@backend/lib/tickets/repository";
import {
  isImmediateQueueEntry,
  queueEntryTrailEvent,
} from "@backend/lib/tickets/queue-entry";
import { deliverQueueEnteredEmail } from "@backend/lib/tickets/queue-email";
import { getPricingSettings } from "@backend/lib/precifica/repository";
import { getTicketForm } from "@backend/lib/tickets/form-config";
import { renderTriageEmail, triageSubject } from "@backend/lib/tickets/email";
import { APPROVAL_REASON_LABELS } from "@backend/lib/tickets/approval-mode";
import { notifyTicketTeamSafe } from "@backend/lib/tickets/notifications";
import { brandedConfig } from "@backend/lib/tickets/opening-email";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET — o que a tela de triagem precisa para mostrar a prévia ANTES de
 * concluir: presets do seletor, valor/hora vigente, exposição aberta e
 * limite. Números vindos do servidor, nunca recalculados no navegador: a
 * decisão final é sempre a do backend (ver `triageTicket`).
 *
 * `hourlyRateCents: null` = não configurado. A tela usa isso para avisar e
 * desabilitar a conclusão faturável, em vez de exibir R$ 0,00.
 */
export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  try {
    await requireTicketsAdmin();
    const { id } = await ctx.params;
    const space = await getActiveSpaceId();
    // F2, resíduo 1 (docs/tickets-2c-fila-sla.md): sem o tenant explícito,
    // um Master com o cookie apontando para outro tenant veria o limite/SLA
    // DELE aqui, enquanto a decisão real (triageTicket, no POST) já usa o
    // `leadforge` fixo — a prévia mentiria sobre o que vai valer de verdade.
    const settings = await getPricingSettings(space, TICKETS_TENANT_ID);
    const hourlyRateCents = await resolveTicketHourlyRateCents(
      space,
      settings.ticketHourlyRateCents,
    );
    const exposure = await openTicketExposureCents(prisma, space, id);

    return NextResponse.json({
      preview: {
        hourlyRateCents,
        currentExposureCents: exposure,
        limitCents: settings.ticketOpenExposureLimitCents,
        estimatePresetMinutes: settings.ticketEstimatePresetMinutes,
        triageSlaHours: settings.ticketTriageSlaHours,
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  try {
    const me = await requireTicketsAdmin();
    const { id } = await ctx.params;
    const body = await req.json().catch(() => ({}));
    const parsed = triageTicketSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const result = await triageTicket(id, parsed.data, me.id);
    const space = await getActiveSpaceId();
    const ticket = result.ticket;

    await logTicketEvent({
      space,
      ticketId: ticket.id,
      type: "ticket.triaged",
      message: `Chamado ${ticket.code} triado (${ticket.billable ? "faturável" : "não faturável"}).`,
      userId: me.id,
      metadata: {
        code: ticket.code,
        estimatedMinutes: ticket.estimatedMinutes,
        estimatedAmountCents: ticket.estimatedAmountCents,
        hourlyRateCentsSnapshot: ticket.hourlyRateCentsSnapshot,
        requiresClientApproval: ticket.requiresClientApproval,
      },
    });
    if (result.clientChange) {
      await logTicketEvent({
        space,
        ticketId: ticket.id,
        type: "ticket.client_linked",
        message: `Cliente do chamado ${ticket.code} definido na triagem.`,
        userId: me.id,
        metadata: {
          code: ticket.code,
          origin: "triage",
          fromClientId: result.clientChange.fromClientId,
          toClientId: result.clientChange.toClientId,
        },
      });
    }
    // Entrada na fila (2C, etapa 4), quando a triagem já liberou o chamado.
    // Depois do commit e best-effort, como o resto da trilha: falhar aqui
    // nunca desfaz uma triagem gravada.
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
    // IMEDIATA (a triagem nunca produz entrada futura, mas a checagem é a
    // mesma das outras duas rotas, por consistência). Best-effort: a
    // reserva por CAS (`ticket-email-delivery.ts`) garante no máximo um
    // `SENT`, e uma falha aqui nunca desfaz a triagem já gravada.
    if (isImmediateQueueEntry(result.queueEntry, new Date())) {
      await deliverQueueEnteredEmail(ticket.id).catch(() => {
        // Idem: nunca lança (o próprio `deliverQueueEnteredEmail` já não
        // lança por falha de SMTP), mas uma falha de infraestrutura
        // inesperada aqui não pode derrubar a resposta da triagem.
      });
    }
    if (result.approvalToken) {
      // O motivo deixou de ser sempre "acima do limite": um espaço
      // configurado para EXIGIR aprovação manda ao aprovador mesmo dentro do
      // limite. Gravar o motivo real é o que deixa a trilha explicar a
      // decisão meses depois, quando a configuração já mudou.
      await logTicketEvent({
        space,
        ticketId: ticket.id,
        type: "ticket.approval_requested",
        message: `Chamado ${ticket.code} — aprovação solicitada. ${APPROVAL_REASON_LABELS[result.approvalNeed.reason]}`,
        userId: me.id,
        metadata: {
          code: ticket.code,
          approvalMode: result.approvalMode,
          approvalReason: result.approvalNeed.reason,
          approvalKind: result.approvalNeed.kind,
          exposureAtTriageCents: ticket.exposureAtTriageCents,
          limitCents: ticket.exposureLimitCentsSnapshot,
        },
      });
      // A equipe é avisada de que há aprovação pendente — exceto quem acabou
      // de concluir a triagem, que sabe. Nunca leva o token: a notificação é
      // lida por várias pessoas e fica gravada.
      await notifyTicketTeamSafe(
        ticket.id,
        {
          kind: "approval_requested",
          occurredAt: new Date(ticket.triagedAt ?? Date.now()),
        },
        { excludeUserId: me.id },
      );
    }

    // O e-mail precisa do registro COMPLETO (o DTO não carrega tudo que o
    // template usa) — relê depois do commit.
    const row = await prisma.ticket.findUniqueOrThrow({ where: { id } });
    const baseCfg = getTicketForm(row.space);
    const cfg = baseCfg
      ? await brandedConfig(row.space, baseCfg, row.projectPlanId)
      : null;

    // Para QUEM vai o pedido de autorização.
    //
    // Quem autoriza gasto é muitas vezes alguém do cliente sem conta no
    // painel — é exatamente o que a configuração do espaço passou a dizer.
    // Sem aprovador cadastrado, continua indo ao solicitante, que é o
    // comportamento de sempre. O aviso puramente informativo (sem token)
    // continua indo ao solicitante nos dois casos: ele é quem abriu o
    // chamado, e não há nada a autorizar.
    const destinatario =
      result.approvalToken && result.approverEmail
        ? result.approverEmail
        : row.requesterEmail;

    // O pedido de autorização foi para OUTRA pessoa? Então o solicitante
    // também precisa saber que o chamado foi analisado — e que ainda NÃO
    // está liberado. Sem esta cópia ele só descobriria a situação pela
    // resposta do aprovador, dias depois.
    const aprovadorDiferente =
      Boolean(result.approvalToken) &&
      destinatario.trim().toLowerCase() !==
        row.requesterEmail.trim().toLowerCase();

    let emailSent = false;
    let requesterNotified = !aprovadorDiferente;
    if (cfg) {
      const baseUrl =
        process.env.NEXT_PUBLIC_BASE_URL || "https://leadforgedigital.com.br";
      // `sendEmail` NÃO lança: devolve `{ success: false }`. Confiar só no
      // `try/catch` marcaria `emailSent = true` com o SMTP fora do ar — e a
      // tela, que existe para avisar da falha, diria que saiu.
      //
      // `ticket.approval_requested` NÃO recebe CC: o HTML carrega token/link
      // de decisão exclusivo do aprovador (`ccDispatchSupported: false`).
      try {
        // `ticket.approval_requested` NÃO recebe CC (token no HTML), mas
        // resolve o senderProfile SUPPORT do registry.
        const approvalDispatch = await resolveEmailDispatch({
          eventKey: "ticket.approval_requested",
          tenantId: row.tenantId,
          space: row.space,
          to: destinatario,
          clientId: row.clientId,
        });
        const enviado = await sendEmail({
          to: destinatario,
          ...(approvalDispatch.senderProfile
            ? { senderProfile: approvalDispatch.senderProfile }
            : {}),
          subject: triageSubject(row, cfg),
          html: renderTriageEmail(row, cfg, {
            approvalUrl: result.approvalToken
              ? `${baseUrl}/chamados/aprovacao?t=${result.approvalToken}`
              : null,
          }),
        });
        emailSent = enviado?.success === true;
      } catch {
        // Triagem já está gravada — a falha vira aviso, nunca rollback.
      }

      if (aprovadorDiferente) {
        try {
          // Cópia informativa SEM token — CC do Space é seguro aqui.
          const copyDispatch = await resolveEmailDispatch({
            eventKey: "ticket.approval_requester_copy",
            tenantId: row.tenantId,
            space: row.space,
            to: row.requesterEmail,
            clientId: row.clientId,
          });
          const copia = await sendEmail({
            to: row.requesterEmail,
            ...(copyDispatch.cc.length > 0 ? { cc: copyDispatch.cc } : {}),
            ...(copyDispatch.senderProfile
              ? { senderProfile: copyDispatch.senderProfile }
              : {}),
            subject: triageSubject(row, cfg),
            html: renderTriageEmail(row, cfg, { pendingElsewhere: true }),
          });
          requesterNotified = copia?.success === true;
        } catch {
          // Secundário em relação ao pedido ao aprovador — que é o que
          // destrava o chamado — e igualmente sem rollback.
        }
      }
    }

    return NextResponse.json({
      ticket,
      decision: result.decision,
      emailSent,
      requesterNotified,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
