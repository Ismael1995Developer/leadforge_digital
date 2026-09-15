/**
 * Vínculo chamado ↔ projeto: leitura dos projetos elegíveis, decisão do
 * responsável e o saldo da reserva do Beta (MyFamily Fase C1).
 *
 * Fica em arquivo próprio, e não em `tickets/repository.ts`, porque atravessa
 * dois domínios (chamado e projeto) e aquele repositório já está grande. As
 * REGRAS continuam puras em `project-link.ts` e
 * `planejamentos/stage-flow.ts` — aqui só há orquestração.
 */

import type {
  Prisma,
  ProjectPlanStageCode,
  TicketWorkKind,
} from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/api";
import { getActiveSpaceId } from "@/lib/spaces/server";
import { getCurrentTenantId } from "@/lib/tenant/context";
import {
  currentStage,
  projectAcceptsCorrectionTickets,
  warrantyWindow,
  type StageSnapshot,
} from "@/lib/planejamentos/stage-flow";
import {
  betaReserveBalance,
  billingFieldsFor,
  checkBugAgainstReserve,
  classifyTicketBilling,
  type BetaReserve,
} from "./project-link";
import { toTicketDTO } from "./repository";
import type { TicketDTO } from "./types";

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
  const tenantId = await getCurrentTenantId();
  const space = spaceOverride ?? (await getActiveSpaceId());
  const now = new Date();

  const plans = await prisma.projectPlan.findMany({
    where: { tenantId, space, deletedAt: null },
    select: {
      id: true,
      name: true,
      warrantyDaysSnapshot: true,
      stages: {
        where: { deletedAt: null },
        select: { code: true, status: true, completedAt: true },
      },
    },
    orderBy: { createdAt: "desc" },
  });

  const out: EligibleProjectDTO[] = [];
  for (const plan of plans) {
    const stages: StageSnapshot[] = plan.stages;
    const verdict = projectAcceptsCorrectionTickets({
      stages,
      warrantyDaysSnapshot: plan.warrantyDaysSnapshot,
      now,
    });
    if (!verdict.eligible || !verdict.reason) continue;

    const beta = stages.find((s) => s.code === "BETA");
    const window = warrantyWindow({
      betaCompletedAt: beta?.completedAt ?? null,
      warrantyDaysSnapshot: plan.warrantyDaysSnapshot,
      now,
    });
    out.push({
      id: plan.id,
      name: plan.name,
      reason: verdict.reason,
      currentStageCode: currentStage(stages)?.code ?? null,
      warrantyEndsAt: window ? window.endAt.toISOString() : null,
    });
  }
  return out;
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

export interface DecideProjectLinkResult {
  ticket: TicketDTO;
  /** Saldo da reserva do Beta depois desta decisão, quando aplicável. */
  reserve: BetaReserve | null;
  overflowMinutes: number;
}

/**
 * Decisão do responsável sobre o vínculo com projeto.
 *
 * Revalida TUDO no backend: tenant, espaço, existência do projeto e
 * elegibilidade pela etapa atual. O `projectPlanId` chega de um select da
 * tela administrativa, mas select não é controle de segurança — quem garante
 * que aquele projeto aceita correção é esta função.
 *
 * Aprovar reclassifica a faturabilidade por `classifyTicketBilling`.
 * Rejeitar não apaga nada: guarda a decisão e o motivo, e o chamado volta a
 * valer pela decisão da triagem.
 */
export async function decideTicketProjectLink(
  input: DecideProjectLinkInput,
  actorId?: string,
): Promise<DecideProjectLinkResult> {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpaceId();
  const now = new Date();

  return prisma.$transaction(async (tx) => {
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
    const reserve = await computeBetaReserve(tx, plan.id, plan.stages);
    const overflow =
      billingKind === "NON_BILLABLE_PROJECT" && ticket.estimatedMinutes
        ? checkBugAgainstReserve({
            reserve,
            estimatedMinutes: ticket.estimatedMinutes,
          })
        : { complementaryHoursRequired: false, overflowMinutes: 0 };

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

    return {
      ticket: toTicketDTO(updated),
      reserve,
      overflowMinutes: overflow.overflowMinutes,
    };
  });
}

/**
 * Horas REAIS gastas em bugs do Beta deste projeto.
 *
 * Soma `Task.trackedSeconds` das Tasks dos chamados que têm vínculo
 * APROVADO, são BUG e foram vinculados na etapa BETA. Nunca uma coluna com o
 * total: soma redundante divergiria do primeiro lançamento de tempo
 * corrigido.
 */
async function computeBetaReserve(
  tx: Prisma.TransactionClient,
  projectPlanId: string,
  stages: { code: ProjectPlanStageCode; estimatedMinutes: number | null }[],
): Promise<BetaReserve> {
  const betaStage = stages.find((s) => s.code === "BETA");

  const bugTickets = await tx.ticket.findMany({
    where: {
      projectPlanId,
      projectLinkState: "APPROVED",
      workKind: "BUG",
      projectStageCodeAtLink: "BETA",
      deletedAt: null,
      taskId: { not: null },
    },
    select: { taskId: true },
  });
  const taskIds = bugTickets
    .map((t) => t.taskId)
    .filter((v): v is string => Boolean(v));

  const agg = taskIds.length
    ? await tx.task.aggregate({
        _sum: { trackedSeconds: true },
        where: { id: { in: taskIds } },
      })
    : { _sum: { trackedSeconds: 0 } };

  return betaReserveBalance({
    reserveMinutes: betaStage?.estimatedMinutes ?? null,
    bugTrackedSeconds: agg._sum.trackedSeconds ?? 0,
  });
}
