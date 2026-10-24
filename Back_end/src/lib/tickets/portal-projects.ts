/**
 * Projetos que aceitam chamado de CORREÇÃO — núcleo único usado pela triagem
 * (admin) e pelo select do portal público de chamados (MyFamily).
 *
 * A regra é a do C1: só Beta em andamento ou garantia válida
 * (`projectAcceptsCorrectionTickets`). Este arquivo só carrega os projetos em
 * UMA query e aplica a regra; triagem e portal diferem apenas no filtro extra
 * (o portal exige `ticketPortalVisible`) e no que expõem.
 *
 * Fica fora de `project-link-repository.ts` e de `repository.ts` porque os
 * dois precisam dele — e um importa o outro; aqui não há ciclo.
 */

import type { Prisma, ProjectPlanStageCode } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import {
  currentStage,
  projectAcceptsCorrectionTickets,
  warrantyWindow,
  type StageSnapshot,
} from "@backend/lib/planejamentos/stage-flow";
import { zonedDate } from "@backend/lib/usuarios/classify-hours";
import { DEFAULT_TIMEZONE } from "@backend/lib/usuarios/schedule";

export interface ProjectAcceptingCorrection {
  id: string;
  name: string;
  /** Por que aceita correção agora. */
  reason: "BETA" | "WARRANTY";
  currentStageCode: ProjectPlanStageCode | null;
  warrantyEndsAt: Date | null;
  ticketPortalRef: string | null;
}

/**
 * Projetos do tenant/espaço que aceitam correção AGORA. Uma query só: a
 * elegibilidade depende da etapa atual, e uma consulta por projeto viraria
 * N+1.
 */
export async function findProjectsAcceptingCorrection(input: {
  tenantId: string;
  space: string;
  now?: Date;
  /** Filtro adicional (ex.: só liberados no portal). Nunca afrouxa o escopo. */
  where?: Prisma.ProjectPlanWhereInput;
}): Promise<ProjectAcceptingCorrection[]> {
  const now = input.now ?? new Date();
  const plans = await prisma.projectPlan.findMany({
    where: {
      ...input.where,
      tenantId: input.tenantId,
      space: input.space,
      deletedAt: null,
    },
    select: {
      id: true,
      name: true,
      warrantyDaysSnapshot: true,
      ticketPortalRef: true,
      cancelledAt: true,
      stages: {
        where: { deletedAt: null },
        select: { code: true, status: true, completedAt: true },
      },
    },
    orderBy: { createdAt: "desc" },
  });

  const out: ProjectAcceptingCorrection[] = [];
  for (const plan of plans) {
    const stages: StageSnapshot[] = plan.stages;
    const verdict = projectAcceptsCorrectionTickets({
      stages,
      warrantyDaysSnapshot: plan.warrantyDaysSnapshot,
      now,
      cancelled: plan.cancelledAt != null,
    });
    if (!verdict.eligible || !verdict.reason) continue;

    const window = warrantyWindow({
      betaCompletedAt:
        stages.find((s) => s.code === "BETA")?.completedAt ?? null,
      warrantyDaysSnapshot: plan.warrantyDaysSnapshot,
      now,
    });
    out.push({
      id: plan.id,
      name: plan.name,
      reason: verdict.reason,
      currentStageCode: currentStage(stages)?.code ?? null,
      warrantyEndsAt: window ? window.endAt : null,
      ticketPortalRef: plan.ticketPortalRef,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Portal público
// ---------------------------------------------------------------------------

/**
 * O que o portal PÚBLICO recebe de um projeto — e nada além disso. Sem id
 * interno, tenant, horas, tarefas, chamados, responsáveis ou valores.
 */
export interface TicketPortalProjectDTO {
  /** Referência opaca; o servidor resolve de volta ao projeto. */
  ref: string;
  name: string;
  phase: "BETA" | "WARRANTY";
  /** Fim da garantia (YYYY-MM-DD, fuso da operação); só na fase WARRANTY. */
  warrantyEndsAt: string | null;
}

function dateOnlyInOperationTz(instant: Date): string {
  const { year, month, day } = zonedDate(instant, DEFAULT_TIMEZONE);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Filtro do portal: só projetos que o admin liberou e que já têm referência. */
const PORTAL_WHERE: Prisma.ProjectPlanWhereInput = {
  ticketPortalVisible: true,
  ticketPortalRef: { not: null },
};

/**
 * Projetos do select do portal: liberados pelo admin E em Beta ou garantia
 * válida. Mesma regra da triagem — liberar no portal nunca amplia quem aceita
 * correção, só restringe quem aparece para fora.
 */
export async function listTicketPortalProjects(input: {
  tenantId: string;
  space: string;
  now?: Date;
}): Promise<TicketPortalProjectDTO[]> {
  const rows = await findProjectsAcceptingCorrection({
    ...input,
    where: PORTAL_WHERE,
  });
  return rows
    .filter((r): r is typeof r & { ticketPortalRef: string } =>
      Boolean(r.ticketPortalRef),
    )
    .map((r) => ({
      ref: r.ticketPortalRef,
      name: r.name,
      phase: r.reason,
      warrantyEndsAt:
        r.reason === "WARRANTY" && r.warrantyEndsAt
          ? dateOnlyInOperationTz(r.warrantyEndsAt)
          : null,
    }));
}

/**
 * Resolve a referência enviada pelo navegador de volta ao projeto — só se ele
 * CONTINUA liberado e em Beta/garantia válida, no mesmo tenant/espaço. Id
 * interno, referência de outro espaço ou projeto que saiu do Beta resolvem
 * para `null`: o chamado abre normalmente, sem pedido de vínculo.
 */
export async function resolveTicketPortalProject(input: {
  tenantId: string;
  space: string;
  ref: string;
  now?: Date;
}): Promise<{ id: string; name: string } | null> {
  const [row] = await findProjectsAcceptingCorrection({
    tenantId: input.tenantId,
    space: input.space,
    now: input.now,
    where: { ...PORTAL_WHERE, ticketPortalRef: input.ref },
  });
  return row ? { id: row.id, name: row.name } : null;
}
