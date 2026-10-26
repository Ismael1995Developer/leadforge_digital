/**
 * Vínculo chamado ↔ projeto: leitura dos projetos elegíveis, decisão do
 * responsável e o saldo da reserva do Beta (MyFamily Fase C1).
 *
 * Fica em arquivo próprio, e não em `tickets/repository.ts`, porque atravessa
 * dois domínios (chamado e projeto) e aquele repositório já está grande. As
 * REGRAS continuam puras em `project-link.ts` e
 * `planejamentos/stage-flow.ts` — aqui só há orquestração.
 */

import type { ProjectPlanStageCode, TicketWorkKind } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { TICKETS_TENANT_ID } from "./scope";
import {
  projectAcceptsCorrectionTickets,
  warrantyWindow,
} from "@backend/lib/planejamentos/stage-flow";
import {
  billingFieldsFor,
  checkBugAgainstReserve,
  classifyTicketBilling,
  isProjectCoveredBilling,
  type BetaReserve,
} from "./project-link";
import {
  supersedeAnsweredApprovalTokens,
  supersedeOpenApprovalTokens,
} from "./approval";
import { isExecutionAllowed } from "./triage";
import {
  enterQueueIfEligible,
  NO_QUEUE_ENTRY,
  type QueueEntryOutcome,
} from "./queue-entry";
import { betaReserveForProject, toTicketDTO } from "./repository";
import { findProjectsAcceptingCorrection } from "./portal-projects";
import { patchStatusWhenExecutionReleased, type TicketDTO } from "./types";

export interface EligibleProjectDTO {
  id: string;
  name: string;
  /** Por que este projeto aceita correção agora. */
  reason: "BETA" | "WARRANTY";
  currentStageCode: ProjectPlanStageCode | null;
  warrantyEndsAt: string | null;
}

/**
 * Projetos que podem receber um chamado como CORREÇÃO.
 *
 * Só Beta em andamento ou garantia válida. Projeto em
 * BACKLOG/PLANNING/DEVELOPMENT/QA/CLOSING não entra: não há entrega para
 * consertar, e oferecê-lo convidaria a carimbar trabalho novo como garantia.
 *
 * Carrega as etapas de todos os projetos do espaço numa query só — a
 * elegibilidade depende da etapa atual, e uma consulta por projeto viraria
 * N+1 na tela de triagem.
 */
export async function listEligibleProjectsForCorrection(
  spaceOverride?: string,
): Promise<EligibleProjectDTO[]> {
  // Dono dos Tickets, o mesmo da triagem: a chave do lock de exposição tem que
  // ser IGUAL nas duas operações para elas se serializarem.
  const tenantId = TICKETS_TENANT_ID;
  const space = spaceOverride ?? (await getActiveSpaceId());

  // Mesmo núcleo do portal público — a regra Beta/garantia mora num lugar só.
  const rows = await findProjectsAcceptingCorrection({ tenantId, space });
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    reason: r.reason,
    currentStageCode: r.currentStageCode,
    warrantyEndsAt: r.warrantyEndsAt ? r.warrantyEndsAt.toISOString() : null,
  }));
}

export interface DecideProjectLinkInput {
  ticketId: string;
  decision: "APPROVE" | "REJECT";
  /** Obrigatório ao aprovar; ignorado ao rejeitar. */
  projectPlanId?: string | null;
  /** Obrigatório ao aprovar: o responsável classifica, nunca o solicitante. */
  workKind?: TicketWorkKind | null;
  reason?: string | null;
}

/**
 * Pedido de aprovação financeira que o vínculo tornou obsoleto. Carrega o
 * que havia sido pedido para a trilha — o chamado continua com o snapshot,
 * mas deixa de tratá-lo como devido.
 */
export interface SupersededApprovalDTO {
  /** Valor que havia sido pedido ao solicitante. Histórico, não é devido. */
  estimatedAmountCents: number | null;
  /** Quando a triagem emitiu o pedido. */
  approvalRequestedAt: string | null;
  /** Links sem resposta que deixaram de decidir. */
  supersededTokens: number;
  /** Respostas já dadas que deixaram de ser aplicáveis (continuam gravadas). */
  supersededAnsweredTokens: number;
  /**
   * O que o solicitante respondeu, PRESERVADO — `null` se não respondeu.
   * Uma recusa continua recusa: só deixou de travar a execução.
   */
  clientDecision: "APPROVED" | "REJECTED" | null;
  /** A Task saiu de um bloqueio causado pela cobrança. */
  executionReleased: boolean;
}

export interface DecideProjectLinkResult {
  ticket: TicketDTO;
  /** Saldo da reserva do Beta depois desta decisão, quando aplicável. */
  reserve: BetaReserve | null;
  overflowMinutes: number;
  /** Presente quando a decisão superou um pedido de aprovação. */
  supersededApproval: SupersededApprovalDTO | null;
  /** Entrada na fila desta decisão (2C, etapa 4) — só para a trilha. */
  queueEntry: QueueEntryOutcome;
}

/**
 * Decisão do responsável sobre o vínculo com projeto.
 *
 * Revalida TUDO no backend: tenant, espaço, existência do projeto e
 * elegibilidade pela etapa atual. O `projectPlanId` chega de um select da
 * tela administrativa, mas select não é controle de segurança — quem garante
 * que aquele projeto aceita correção é esta função.
 *
 * Aprovar reclassifica a faturabilidade por `classifyTicketBilling`. Se a
 * nova classificação for gratuidade de projeto e o chamado já esperava aval
 * financeiro do solicitante, o pedido é superado (ver abaixo).
 * Rejeitar não apaga nada: guarda a decisão e o motivo, e o chamado volta a
 * valer pela decisão da triagem.
 */
export async function decideTicketProjectLink(
  input: DecideProjectLinkInput,
  actorId?: string,
): Promise<DecideProjectLinkResult> {
  // Dono dos Tickets, o mesmo da triagem: a chave do lock de exposição tem que
  // ser IGUAL nas duas operações para elas se serializarem.
  const tenantId = TICKETS_TENANT_ID;
  const space = await getActiveSpaceId();
  const now = new Date();

  return prisma.$transaction(async (tx) => {
    // MESMO lock da triagem: vínculo e triagem mexem na faturabilidade e na
    // exposição do espaço. Sem ele, uma triagem concorrente leria o chamado
    // antes do vínculo e emitiria um pedido de aprovação logo depois de o
    // chamado ter virado gratuito.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ticket-exposure:${tenantId}:${space}`})::bigint)`;

    const ticket = await tx.ticket.findFirst({
      where: { id: input.ticketId, tenantId, space, deletedAt: null },
    });
    if (!ticket) throw new NotFoundError("Chamado não encontrado");
    if (ticket.projectLinkState === "APPROVED") {
      throw new ConflictError(
        "O vínculo deste chamado com projeto já foi aprovado.",
      );
    }

    if (input.decision === "REJECT") {
      const updated = await tx.ticket.update({
        where: { id: ticket.id },
        data: {
          projectLinkState: "REJECTED",
          projectPlanId: null,
          projectStageCodeAtLink: null,
          projectLinkDecisionAt: now,
          projectLinkDecisionById: actorId ?? null,
          projectLinkReason: input.reason ?? null,
        },
      });
      return {
        ticket: toTicketDTO(updated),
        reserve: null,
        overflowMinutes: 0,
        supersededApproval: null,
        // REJEITAR vínculo nunca libera nada: `triageState` e `billingKind`
        // ficam como a triagem deixou, e um chamado que já estivesse
        // liberado já teria entrado na fila na própria triagem. Não chamar
        // `enterQueueIfEligible` aqui também evita o único caso em que ela
        // erraria: um chamado LEGADO (liberado antes da 2C, sem
        // `queueEnteredAt`) ganharia entrada e prazo novos por causa de uma
        // rejeição — um backfill acidental, que D16 proíbe.
        queueEntry: NO_QUEUE_ENTRY,
      };
    }

    if (!input.projectPlanId) {
      throw new BadRequestError("Selecione o projeto para aprovar o vínculo.");
    }
    if (!input.workKind) {
      throw new BadRequestError(
        "Classifique o chamado como bug ou melhoria para aprovar o vínculo.",
      );
    }

    // Projeto no MESMO tenant/espaço — nunca vínculo cross-space.
    const plan = await tx.projectPlan.findFirst({
      where: { id: input.projectPlanId, tenantId, space, deletedAt: null },
      select: {
        id: true,
        warrantyDaysSnapshot: true,
        cancelledAt: true,
        stages: {
          where: { deletedAt: null },
          select: {
            code: true,
            status: true,
            completedAt: true,
            estimatedMinutes: true,
          },
        },
      },
    });
    if (!plan) throw new NotFoundError("Projeto não encontrado neste espaço");
    if (plan.cancelledAt) {
      throw new ConflictError(
        "Este projeto foi cancelado — não pode receber um chamado como correção.",
      );
    }

    const verdict = projectAcceptsCorrectionTickets({
      stages: plan.stages,
      warrantyDaysSnapshot: plan.warrantyDaysSnapshot,
      now,
    });
    if (!verdict.eligible) {
      throw new ConflictError(
        "Este projeto não está em Beta nem com garantia válida — não pode receber um chamado como correção.",
      );
    }

    // Etapa CONGELADA no vínculo: o projeto pode avançar depois, e isso não
    // pode reclassificar um chamado já decidido.
    const stageCodeAtLink: ProjectPlanStageCode =
      verdict.reason === "BETA" ? "BETA" : "WARRANTY";
    const window = warrantyWindow({
      betaCompletedAt:
        plan.stages.find((s) => s.code === "BETA")?.completedAt ?? null,
      warrantyDaysSnapshot: plan.warrantyDaysSnapshot,
      now,
    });

    const billingKind = classifyTicketBilling({
      workKind: input.workKind,
      stageCodeAtLink,
      linkApproved: true,
      warrantyActive: Boolean(window?.active),
      // Sem projeto, valeria o que a triagem já tinha decidido.
      fallback: ticket.billable === false ? "NON_BILLABLE_OTHER" : "BILLABLE",
    });

    // Reserva do Beta: horas REAIS dos bugs já vinculados a este projeto.
    const reserve = await betaReserveForProject(tx, {
      projectPlanId: plan.id,
      reserveMinutes:
        plan.stages.find((s) => s.code === "BETA")?.estimatedMinutes ?? null,
      excludeTicketId: ticket.id,
    });
    const overflow =
      billingKind === "NON_BILLABLE_PROJECT" && ticket.estimatedMinutes
        ? checkBugAgainstReserve({
            reserve,
            estimatedMinutes: ticket.estimatedMinutes,
          })
        : { complementaryHoursRequired: false, overflowMinutes: 0 };

    // Ordem inversa (dado antigo ou corrida): o chamado já foi triado e
    // espera o aval do solicitante para uma cobrança que este vínculo acaba
    // de tornar gratuita. O pedido cai AQUI — nunca sobra um link capaz de
    // aprovar cobrança que não existe mais. Tokens antes do chamado: mesma
    // ordem de locks do consumo do link.
    const coveredByProject = isProjectCoveredBilling(billingKind);
    let supersededTokens = 0;
    let supersededAnsweredTokens = 0;
    if (coveredByProject) {
      supersededTokens = await supersedeOpenApprovalTokens(tx, {
        ticketId: ticket.id,
        reason: "PROJECT_LINK_NON_BILLABLE",
        now,
      });
      // Resposta JÁ DADA (aprovou ou recusou) fica gravada como foi — só
      // deixa de ser aplicável, porque a cobrança a que respondia acabou.
      supersededAnsweredTokens = await supersedeAnsweredApprovalTokens(tx, {
        ticketId: ticket.id,
        reason: "PROJECT_LINK_NON_BILLABLE",
        now,
      });
      // Sem resposta ainda: sai da espera. Condicional no WHERE: se o
      // solicitante respondeu nesse meio-tempo, a resposta é preservada.
      // Recusa NÃO vira READY — `triageState` é o registro do que ele
      // respondeu; quem deixa de travar é a regra de execução.
      const statusPatch = patchStatusWhenExecutionReleased(ticket.status);
      await tx.ticket.updateMany({
        where: { id: ticket.id, triageState: "AWAITING_CLIENT_APPROVAL" },
        data: {
          triageState: "READY",
          requiresClientApproval: false,
          ...(statusPatch ?? {}),
        },
      });
    }

    const updated = await tx.ticket.update({
      where: { id: ticket.id },
      data: {
        projectPlanId: plan.id,
        projectLinkState: "APPROVED",
        projectStageCodeAtLink: stageCodeAtLink,
        projectLinkDecisionAt: now,
        projectLinkDecisionById: actorId ?? null,
        projectLinkReason: input.reason ?? null,
        workKind: input.workKind,
        complementaryHoursRequired: overflow.complementaryHoursRequired,
        ...billingFieldsFor(billingKind),
      },
    });

    // Liberação derivada da MESMA regra que trava a Task, antes e depois —
    // nunca uma segunda versão da condição.
    const executionReleased =
      !isExecutionAllowed(ticket) && isExecutionAllowed(updated);

    // Vínculo aprovado DEPOIS da triagem é a terceira porta de entrada da
    // fila (seção 3.1): um chamado em AWAITING/REJECTED/DEFERRED cuja
    // cobrança acabou de deixar de existir entra agora, com
    // `projectLinkDecisionAt` como instante. Vínculo aprovado ANTES da
    // triagem não cai aqui — segue PENDING_TRIAGE e entra na triagem, com
    // `triagedAt`. A regra que distingue os dois é `resolveQueueEntryInstant`
    // (`max(triagedAt, projectLinkDecisionAt)`), não este arquivo.
    //
    // Sob o MESMO lock de exposição da triagem: uma triagem concorrente não
    // consegue gravar uma segunda entrada, e o `WHERE queueEnteredAt IS NULL`
    // garante o resto.
    const queueEntry = await enterQueueIfEligible(tx, updated);
    const supersededApproval: SupersededApprovalDTO | null =
      coveredByProject &&
      (supersededTokens > 0 ||
        supersededAnsweredTokens > 0 ||
        executionReleased)
        ? {
            estimatedAmountCents: ticket.estimatedAmountCents,
            approvalRequestedAt: ticket.triagedAt
              ? ticket.triagedAt.toISOString()
              : null,
            supersededTokens,
            supersededAnsweredTokens,
            clientDecision:
              updated.triageState === "APPROVED" ||
              updated.triageState === "REJECTED"
                ? updated.triageState
                : null,
            executionReleased,
          }
        : null;

    return {
      ticket: toTicketDTO(updated),
      reserve,
      overflowMinutes: overflow.overflowMinutes,
      supersededApproval,
      queueEntry,
    };
  });
}
