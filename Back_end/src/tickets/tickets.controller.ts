/**
 * NestJS do domínio Tickets — lista e sub-recursos de `:id` (Fase 9).
 *
 * Controller fino sobre `@backend/lib/tickets/*`. Prefixo
 * `/api/painel/tickets` só no Nest (Fase 11 — reservas Next removidas).
 *
 * Auth helpers de `@backend/lib/tickets/scope`: `requireTicketsUser`,
 * `requireTicketsAdmin`, `requireTicketsOwner` — chamados nos handlers
 * exatamente como no Next.
 */

import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Patch,
  Put,
  Query,
  Res,
  StreamableFile,
} from "@nestjs/common";
import type { Response } from "express";
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
} from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { prisma } from "@backend/lib/prisma";
import { sendEmail } from "@backend/lib/email/sender";
import { resolveEmailDispatch } from "@backend/lib/email/resolve-dispatch";
import {
  requireTicketsUser,
  requireTicketsAdmin,
  TICKETS_TENANT_ID,
} from "@backend/lib/tickets/scope";
import { TICKET_STATUSES, type TicketStatus } from "@backend/lib/tickets/types";
import {
  getTicket,
  getTicketAttachmentForDownload,
  getTicketStats,
  listTickets,
  logTicketEvent,
  updateTicket,
  softDeleteTicket,
  createAdditionalTicketTask,
  ensureTicketTask,
  openTicketExposureCents,
  resolveTicketHourlyRateCents,
  triageTicket,
} from "@backend/lib/tickets/repository";
import {
  updateTicketSchema,
  ticketCommunicationSchema,
  ticketClientLinkSchema,
  closureManagerDecisionSchema,
  projectLinkDecisionSchema,
  triageTicketSchema,
} from "@backend/lib/tickets/validation";
import { resolveSlaClass } from "@backend/lib/tickets/queue";
import { getTicketForm } from "@backend/lib/tickets/form-config";
import {
  priorityChangedSubject,
  renderPriorityChangedEmail,
  renderTriageEmail,
  triageSubject,
} from "@backend/lib/tickets/email";
import {
  brandedConfig,
  deliverOpeningEmail,
} from "@backend/lib/tickets/opening-email";
import { canReadFinance } from "@backend/lib/financeiro/authz";
import {
  getRequesterTicketTimeline,
  getTicketTimeline,
} from "@backend/lib/tickets/timeline-repository";
import { documentDownloadHeaders } from "@backend/lib/tickets/attachment-serving";
import { readUpload } from "@backend/lib/uploads/storage";
import {
  getTicketCommunication,
  previewTicketCommunication,
  sendTicketCommunication,
} from "@backend/lib/tickets/communication-repository";
import {
  getTicketClientLink,
  setTicketClient,
} from "@backend/lib/tickets/client-link-repository";
import {
  convertTicketToProject,
  decideClosureAsManager,
} from "@backend/lib/tickets/closure-repository";
import { sendClosureCompletedEmail } from "@backend/lib/tickets/closure-notify";
import {
  listEligibleProjectsForCorrection,
  decideTicketProjectLink,
} from "@backend/lib/tickets/project-link-repository";
import {
  isImmediateQueueEntry,
  queueEntryTrailEvent,
} from "@backend/lib/tickets/queue-entry";
import { deliverQueueEnteredEmail } from "@backend/lib/tickets/queue-email";
import { getPricingSettings } from "@backend/lib/precifica/repository";
import { sendEmail as sendEmailLib } from "@backend/lib/email";
import { APPROVAL_REASON_LABELS } from "@backend/lib/tickets/approval-mode";
import { notifyTicketTeamSafe } from "@backend/lib/tickets/notifications";

@Controller("api/painel/tickets")
export class TicketsController {
  // ── GET /api/painel/tickets ─────────────────────────────────────────

  @Get()
  async listar(@Query("status") statusParam?: string, @Query("q") q?: string) {
    await requireTicketsUser();
    const status = TICKET_STATUSES.includes(statusParam as TicketStatus)
      ? (statusParam as TicketStatus)
      : undefined;
    const trimmed = q?.trim() || undefined;

    const [tickets, stats] = await Promise.all([
      listTickets({ status, q: trimmed }),
      getTicketStats(),
    ]);
    return { tickets, stats };
  }

  // ── GET /api/painel/tickets/:id ─────────────────────────────────────

  @Get(":id")
  async ler(@Param("id") id: string) {
    await requireTicketsUser();
    const ticket = await getTicket(id);
    if (!ticket) throw new NotFoundError("Chamado não encontrado");
    return { ticket };
  }

  // ── PATCH /api/painel/tickets/:id ───────────────────────────────────

  @Patch(":id")
  async atualizar(@Param("id") id: string, @Body() body: unknown) {
    const me = await requireTicketsUser();
    const parsed = updateTicketSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestError("Dados inválidos.");
    }

    if (parsed.data.priority !== undefined && me.role !== "admin") {
      throw new ForbiddenError(
        "Só administrador altera a prioridade de um chamado.",
      );
    }

    const result = await updateTicket(id, parsed.data, me.id);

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
          // Best-effort: a reclassificação já está gravada.
        }
      }
    }

    return { ticket: result.ticket };
  }

  // ── DELETE /api/painel/tickets/:id ──────────────────────────────────

  @Delete(":id")
  async apagar(@Param("id") id: string) {
    await requireTicketsUser();
    await softDeleteTicket(id);
    return { ok: true };
  }

  // ── GET /api/painel/tickets/:id/historico ────────────────────────────

  @Get(":id/historico")
  async historico(@Param("id") id: string, @Query("view") view?: string) {
    await requireTicketsUser();

    if (view === "requester") {
      const items = await getRequesterTicketTimeline(id);
      if (!items) throw new NotFoundError("Chamado não encontrado");
      return { items, view: "requester" };
    }

    const canSeeFinance = await canReadFinance();
    const result = await getTicketTimeline(id, { canSeeFinance });
    if (!result) throw new NotFoundError("Chamado não encontrado");
    return { ...result, view: "team", canSeeFinance };
  }

  // ── GET /api/painel/tickets/:id/anexos/:attachmentId/download ───────

  @Get(":id/anexos/:attachmentId/download")
  async baixarAnexo(
    @Param("id") id: string,
    @Param("attachmentId") attachmentId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    await requireTicketsUser();

    const anexo = await getTicketAttachmentForDownload(id, attachmentId);
    if (!anexo) throw new NotFoundError("Anexo não encontrado");

    // Arquivo ausente do volume ou caminho gravado fora da raiz: para quem
    // clica é "não encontrado", nunca um 500 que vaza o caminho do servidor.
    let buf: Buffer;
    try {
      buf = await readUpload(anexo.filePath);
    } catch {
      throw new NotFoundError(
        "O arquivo deste anexo não está mais disponível. Peça o reenvio ao solicitante.",
      );
    }

    // Mesma regra dos documentos de Projetos: tipo pela extensão, `inline`
    // só para imagem raster e PDF confirmados pelos bytes (Word, Excel e o
    // resto descem como download), com nosniff/CSP/no-store. A Nest não
    // sobrescreve cabeçalho já definido ao servir o `StreamableFile`.
    res.set(documentDownloadHeaders(anexo.fileName, buf));
    return new StreamableFile(new Uint8Array(buf));
  }

  // ── GET/POST /api/painel/tickets/:id/comunicacao ────────────────────

  @Get(":id/comunicacao")
  async lerComunicacao(@Param("id") id: string) {
    const me = await requireTicketsUser();
    const data = await getTicketCommunication(id);
    return { ...data, canSend: me.role === "admin" };
  }

  @Post(":id/comunicacao")
  @HttpCode(200)
  async enviarComunicacao(@Param("id") id: string, @Body() body: unknown) {
    const me = await requireTicketsAdmin();
    const parsed = ticketCommunicationSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestError("Dados inválidos.");
    }
    const input = parsed.data;
    if (input.action === "preview") {
      return { preview: await previewTicketCommunication(id, input) };
    }
    const result = await sendTicketCommunication(id, input, { id: me.id });
    return result;
  }

  // ── GET/PUT /api/painel/tickets/:id/cliente ─────────────────────────

  @Get(":id/cliente")
  async lerCliente(@Param("id") id: string) {
    await requireTicketsAdmin();
    const clientLink = await getTicketClientLink(id);
    return { clientLink };
  }

  @Put(":id/cliente")
  @HttpCode(200)
  async salvarCliente(@Param("id") id: string, @Body() body: unknown) {
    const me = await requireTicketsAdmin();
    const parsed = ticketClientLinkSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestError("Dados inválidos.");
    }

    const { code, change } = await setTicketClient(id, parsed.data.clientId);
    if (change) {
      await logTicketEvent({
        space: await getActiveSpaceId(),
        ticketId: id,
        type: "ticket.client_linked",
        message: `Cliente do chamado ${code} alterado pela equipe.`,
        userId: me.id,
        metadata: {
          code,
          origin: "manual",
          fromClientId: change.fromClientId,
          toClientId: change.toClientId,
        },
      });
    }

    return {
      changed: Boolean(change),
      clientLink: await getTicketClientLink(id),
    };
  }

  // ── POST /api/painel/tickets/:id/converter-projeto ──────────────────

  @Post(":id/converter-projeto")
  @HttpCode(200)
  async converterProjeto(@Param("id") id: string) {
    const me = await requireTicketsAdmin();
    const result = await convertTicketToProject({
      ticketId: id,
      space: await getActiveSpaceId(),
      actorId: me.id,
    });
    return {
      ok: true,
      outcome: result.outcome,
      projectPlanId: result.projectPlanId,
    };
  }

  // ── POST /api/painel/tickets/:id/encerramento ──────────────────────

  @Post(":id/encerramento")
  @HttpCode(200)
  async encerramento(@Param("id") id: string, @Body() body: unknown) {
    const me = await requireTicketsAdmin();
    const parsed = closureManagerDecisionSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestError("Dados inválidos.");
    }

    const result = await decideClosureAsManager({
      ticketId: id,
      space: await getActiveSpaceId(),
      decision: parsed.data.decision,
      justification: parsed.data.justification ?? null,
      actorId: me.id,
    });

    if (result.outcome === "CLOSED") {
      await sendClosureCompletedEmail(result.cycleId);
    }

    return { ok: true, outcome: result.outcome };
  }

  // ── GET /api/painel/tickets/:id/projetos-elegiveis ──────────────────

  @Get(":id/projetos-elegiveis")
  async projetosElegiveis(@Param("id") id: string) {
    await requireTicketsAdmin();
    const ticket = await getTicket(id);
    if (!ticket) throw new NotFoundError("Chamado não encontrado");
    const projects = await listEligibleProjectsForCorrection();
    return { projects };
  }

  // ── POST /api/painel/tickets/:id/reenviar-abertura ──────────────────

  @Post(":id/reenviar-abertura")
  @HttpCode(200)
  async reenviarAbertura(@Param("id") id: string) {
    const me = await requireTicketsAdmin();
    const ticket = await getTicket(id);
    if (!ticket) throw new NotFoundError("Chamado não encontrado");

    const r = await deliverOpeningEmail(ticket.id, {
      trigger: "RESEND",
      requestedById: me.id,
    });
    switch (r.outcome) {
      case "SENT":
        return {
          ok: true,
          outcome: r.outcome,
          message: "Aviso reenviado à equipe.",
        };
      case "ALREADY_SENT":
        return {
          ok: true,
          outcome: r.outcome,
          message:
            "O aviso já foi enviado — nada foi reenviado, para não duplicar.",
        };
      case "IN_PROGRESS":
        // 409 — o HttpErrorFilter lida; mas queremos o corpo exato.
        // Lançar com body customizado: usamos throw direto.
        throw Object.assign(
          new Error("Já existe um envio em andamento. Aguarde um instante."),
          { statusCode: 409 },
        );
      case "RATE_LIMITED":
        throw Object.assign(
          new Error(r.message ?? "Limite de reenvios atingido."),
          { statusCode: 429 },
        );
      case "SKIPPED":
        throw new BadRequestError(r.message ?? "Envio não realizado.");
      case "FAILED":
        throw Object.assign(new Error(r.message ?? "Falha no envio."), {
          statusCode: 502,
        });
      case "NOT_FOUND":
        throw new NotFoundError("Chamado não encontrado");
    }
  }

  // ── POST /api/painel/tickets/:id/tarefa ─────────────────────────────

  @Post(":id/tarefa")
  @HttpCode(200)
  async criarTarefa(@Param("id") id: string) {
    const me = await requireTicketsAdmin();
    const current = await getTicket(id);
    if (!current) throw new NotFoundError("Chamado não encontrado");

    const ticket =
      current.tasks.length === 0 && !current.taskId
        ? await ensureTicketTask(id, me.id)
        : await createAdditionalTicketTask(id, me.id);

    return { ticket };
  }

  // ── GET/POST /api/painel/tickets/:id/triagem ────────────────────────

  @Get(":id/triagem")
  async previaTriagem(@Param("id") id: string) {
    await requireTicketsAdmin();
    const space = await getActiveSpaceId();
    const settings = await getPricingSettings(space, TICKETS_TENANT_ID);
    const hourlyRateCents = await resolveTicketHourlyRateCents(
      space,
      settings.ticketHourlyRateCents,
    );
    const exposure = await openTicketExposureCents(prisma, space, id);

    return {
      preview: {
        hourlyRateCents,
        currentExposureCents: exposure,
        limitCents: settings.ticketOpenExposureLimitCents,
        estimatePresetMinutes: settings.ticketEstimatePresetMinutes,
        triageSlaHours: settings.ticketTriageSlaHours,
      },
    };
  }

  @Post(":id/triagem")
  @HttpCode(200)
  async concluirTriagem(@Param("id") id: string, @Body() body: unknown) {
    const me = await requireTicketsAdmin();
    const parsed = triageTicketSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestError("Dados inválidos.");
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

    const filaEvento = queueEntryTrailEvent(result.queueEntry, ticket);
    if (filaEvento) {
      await logTicketEvent({
        space,
        ticketId: ticket.id,
        userId: me.id,
        ...filaEvento,
      });
    }

    if (isImmediateQueueEntry(result.queueEntry, new Date())) {
      await deliverQueueEnteredEmail(ticket.id).catch(() => {});
    }

    if (result.approvalToken) {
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
      await notifyTicketTeamSafe(
        ticket.id,
        {
          kind: "approval_requested",
          occurredAt: new Date(ticket.triagedAt ?? Date.now()),
        },
        { excludeUserId: me.id },
      );
    }

    const row = await prisma.ticket.findUniqueOrThrow({ where: { id } });
    const baseCfg = getTicketForm(row.space);
    const cfg = baseCfg
      ? await brandedConfig(row.space, baseCfg, row.projectPlanId)
      : null;

    const destinatario =
      result.approvalToken && result.approverEmail
        ? result.approverEmail
        : row.requesterEmail;

    const aprovadorDiferente =
      Boolean(result.approvalToken) &&
      destinatario.trim().toLowerCase() !==
        row.requesterEmail.trim().toLowerCase();

    let emailSent = false;
    let requesterNotified = !aprovadorDiferente;
    if (cfg) {
      const baseUrl =
        process.env.NEXT_PUBLIC_BASE_URL || "https://leadforgedigital.com.br";

      try {
        const approvalDispatch = await resolveEmailDispatch({
          eventKey: "ticket.approval_requested",
          tenantId: row.tenantId,
          space: row.space,
          to: destinatario,
          clientId: row.clientId,
        });
        const enviado = await sendEmailLib({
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
          const copyDispatch = await resolveEmailDispatch({
            eventKey: "ticket.approval_requester_copy",
            tenantId: row.tenantId,
            space: row.space,
            to: row.requesterEmail,
            clientId: row.clientId,
          });
          const copia = await sendEmailLib({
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
          // Secundário — nunca rollback.
        }
      }
    }

    return {
      ticket,
      decision: result.decision,
      emailSent,
      requesterNotified,
    };
  }

  // ── POST /api/painel/tickets/:id/vinculo-projeto ────────────────────

  @Post(":id/vinculo-projeto")
  @HttpCode(200)
  async vinculoProjeto(@Param("id") id: string, @Body() body: unknown) {
    const me = await requireTicketsAdmin();
    const parsed = projectLinkDecisionSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestError("Dados inválidos.");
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

    const filaEvento = queueEntryTrailEvent(result.queueEntry, ticket);
    if (filaEvento) {
      await logTicketEvent({
        space,
        ticketId: ticket.id,
        userId: me.id,
        ...filaEvento,
      });
    }

    if (isImmediateQueueEntry(result.queueEntry, new Date())) {
      await deliverQueueEnteredEmail(ticket.id).catch(() => {});
    }

    if (result.supersededApproval) {
      const superseded = result.supersededApproval;
      const cobertura =
        ticket.billingKind === "NON_BILLABLE_WARRANTY" ? "garantia" : "projeto";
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

    return {
      ticket,
      reserve: result.reserve,
      overflowMinutes: result.overflowMinutes,
      supersededApproval: result.supersededApproval,
    };
  }
}
