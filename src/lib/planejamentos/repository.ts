/**
 * Ciclo de vida operacional do ProjectPlan (MyFamily) — IN_PROGRESS →
 * IN_REVIEW (automático) → APPROVED (só ação explícita do usuário).
 *
 * `ProjectPlan`/`toProjectPlanDTO` continuam vivendo em `lib/reunioes/` (é
 * lá que o plano nasce, ao encerrar uma reunião) — este módulo só ACRESCENTA
 * o ciclo de vida por cima do que já existe, reaproveitando o mesmo DTO em
 * vez de duplicá-lo. A leitura agregada (progresso/horas/estimativa) segue
 * inteiramente em `lib/relatorios/planejamentos-report.ts`, derivada das
 * Tasks — este módulo nunca soma hora nem recalcula progresso, só decide
 * QUANDO o status do plano muda.
 *
 * ProjectPlan só existe hoje onde `showMeetingProjectPlanning` é true (só
 * Space MyFamily — `endMeeting` rejeita criar plano em qualquer outro
 * espaço). O ciclo de vida abaixo é, por isso, estruturalmente exclusivo do
 * MyFamily: não precisa de um gate `space.id === "myfamily"` redundante, e
 * chamar estas funções em outro Space nunca encontra um plano pra agir.
 */

import { prisma } from "@/lib/prisma";
import type {
  Prisma,
  ProjectPlan,
  ProjectComplexity,
  ProjectPlanOrigin,
  ProjectPlanStageCode,
} from "@prisma/client";
import { BadRequestError, NotFoundError, ConflictError } from "@/lib/api";
import { getCurrentTenantId } from "@/lib/tenant/context";
import { getActiveSpace } from "@/lib/spaces/server";
import { getSpace, type SpaceId } from "@/lib/spaces/config";
import { logInfo } from "@/lib/observability/logger";
import { summarizeTaskStatuses, planPendingCount } from "@/lib/relatorios/calc";
// Tipo apenas (sem valor em runtime) — `reunioes/types.ts` não importa nada
// deste módulo, então isso não fecha ciclo nenhum.
import type { ProjectPlanDTO } from "@/lib/reunioes/types";
import { getPricingSettings } from "@/lib/precifica/repository";
import { buildDefaultStages, validatePlanningMinutes } from "./stages";
import { assertEstimateWithinLimit, type TemplateTaskInput } from "./templates";
import {
  STAGE_GATE_TITLES_LIMIT,
  STAGE_REVERT_MESSAGES,
  STAGE_TRANSITION_MESSAGES,
  StageGateBlockedError,
  normalizeRevertReason,
  planStageRevert,
  planStageTransition,
} from "./stage-flow";

/**
 * Movida de `lib/reunioes/repository.ts` pra cá (Fase "Lifecycle
 * operacional"): aquele módulo já importa `tarefas/repository.ts`
 * (createTask) e agora `tarefas/repository.ts` precisa importar deste
 * arquivo (maybeAdvanceProjectPlanToReview) — manter o mapper em reunioes
 * fecharia um ciclo (tarefas → planejamentos → reunioes → tarefas). Aqui,
 * `planejamentos` não depende de nenhum dos dois, então não há ciclo.
 * `reunioes/repository.ts` agora importa esta função em vez de defini-la.
 */
export function toProjectPlanDTO(p: ProjectPlan): ProjectPlanDTO {
  return {
    ...p,
    startDate: p.startDate.toISOString().slice(0, 10),
    endDate: p.endDate.toISOString().slice(0, 10),
    reviewedAt: p.reviewedAt ? p.reviewedAt.toISOString() : null,
    completedAt: p.completedAt ? p.completedAt.toISOString() : null,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
    deletedAt: p.deletedAt ? p.deletedAt.toISOString() : null,
  };
}

/**
 * Lock consultivo por (tenant, plano) — mesmo padrão de `acquireTaskStatusLock`
 * em `lib/tarefas/repository.ts` (`pg_advisory_xact_lock`, dura só a
 * transação corrente). Serializa: (a) duas Tasks do MESMO plano concluídas
 * concorrentemente, cada uma tentando decidir a transição pra IN_REVIEW; (b)
 * uma tentativa de aprovar/"faltou algo" concorrente com essa decisão
 * automática; e (c) `createTask` vinculando uma Task nova ao MESMO instante
 * em que o plano pode estar virando IN_REVIEW (ver `resolveProjectPlanLink`
 * em `lib/tarefas/repository.ts` — reusa esta mesma função, nunca uma chave
 * paralela). Sob READ COMMITTED, quem espera o lock só vê os efeitos de
 * quem o segurava DEPOIS do commit dela — por isso a releitura do status
 * abaixo, sempre feita SOB o lock, é o que garante exatamente 1 transição.
 *
 * Exportada (não mais privada deste módulo) especificamente para esse
 * reaproveitamento por `createTask` — nenhum outro chamador deveria precisar
 * dela diretamente; prefira `maybeAdvanceProjectPlanToReview` quando o caso
 * for "uma Task deste plano acabou de ser concluída".
 */
export async function acquireProjectPlanLock(
  tx: Prisma.TransactionClient,
  tenantId: string,
  projectPlanId: string,
): Promise<void> {
  const key = `project-plan:${tenantId}:${projectPlanId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
}

/**
 * Decide se `projectPlanId` deve avançar automaticamente pra IN_REVIEW —
 * chamada por `updateTask`/`moveTask` (lib/tarefas/repository.ts) na MESMA
 * transação em que uma Task do plano acabou de ser concluída, depois de já
 * ter fechado a sessão ativa e carimbado `completedAt` dela. Nunca chamada
 * fora desse contexto (não é uma rota pública).
 *
 * Só transiciona se: o plano está IN_PROGRESS (nunca pula de IN_REVIEW/
 * APPROVED de novo, nem reage a um plano já revisado); há pelo menos 1 task
 * no plano; e sobrou ZERO pendente (nem em andamento, nem cancelada) E pelo
 * menos 1 foi de fato CONCLUÍDA — "a última Task ATIVA foi concluída", não
 * "todas foram canceladas" (isso não é trabalho concluído, não há o que
 * revisar). Reaproveita `summarizeTaskStatuses`/`planPendingCount`
 * (lib/relatorios/calc.ts) — a MESMA fórmula que já define "pendente" nos
 * relatórios, nunca uma contagem paralela.
 */
export async function maybeAdvanceProjectPlanToReview(
  tx: Prisma.TransactionClient,
  tenantId: string,
  projectPlanId: string,
): Promise<void> {
  await acquireProjectPlanLock(tx, tenantId, projectPlanId);

  const plan = await tx.projectPlan.findFirst({
    where: { id: projectPlanId, tenantId, deletedAt: null },
    select: { status: true, space: true },
  });
  if (!plan || plan.status !== "IN_PROGRESS") return;

  const doneStatuses = getSpace(plan.space as SpaceId).board.doneStatuses;
  const [statusGroups, taskCount] = await Promise.all([
    tx.task.groupBy({
      by: ["status"],
      where: { projectPlanId, deletedAt: null },
      _count: { _all: true },
    }),
    tx.task.count({ where: { projectPlanId, deletedAt: null } }),
  ]);
  if (taskCount === 0) return; // plano sem tarefas — nada a revisar ainda

  const { done, cancelled } = summarizeTaskStatuses(
    statusGroups,
    doneStatuses,
    taskCount,
  );
  const pending = planPendingCount(taskCount, done, cancelled);
  if (pending > 0 || done === 0) return;

  await tx.projectPlan.update({
    where: { id: projectPlanId },
    data: { status: "IN_REVIEW", reviewedAt: new Date() },
  });
  await logInfo({
    scope: "planejamentos",
    action: "project-plan-review",
    message: "Planejamento avançou automaticamente para revisão.",
    tenantId,
    space: plan.space,
    metadata: { projectPlanId, taskCount, doneCount: done },
  });
}

/**
 * "Aprovar planejamento" — ação EXPLÍCITA do usuário (nunca automática).
 * Só aceita a partir de IN_REVIEW: rejeita pular direto de IN_PROGRESS
 * (nada foi revisado ainda) e rejeita reaprovar um plano já APPROVED
 * (idempotência — 2ª chamada, duplo clique ou retry, nunca "reaprova").
 */
export async function approveProjectPlan(
  id: string,
  actorId?: string,
): Promise<ProjectPlanDTO> {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpace();

  return prisma.$transaction(async (tx) => {
    await acquireProjectPlanLock(tx, tenantId, id);
    const plan = await tx.projectPlan.findFirst({
      where: { id, tenantId, space: space.id, deletedAt: null },
    });
    if (!plan) throw new NotFoundError("Planejamento não encontrado");
    if (plan.status === "APPROVED") {
      throw new ConflictError("Planejamento já está aprovado.");
    }
    if (plan.status !== "IN_REVIEW") {
      throw new ConflictError(
        "Planejamento só pode ser aprovado depois de entrar em revisão.",
      );
    }

    const updated = await tx.projectPlan.update({
      where: { id },
      data: { status: "APPROVED", completedAt: new Date() },
    });
    await logInfo({
      scope: "planejamentos",
      action: "project-plan-approved",
      message: "Planejamento aprovado.",
      tenantId,
      space: space.id,
      userId: actorId,
      metadata: { projectPlanId: id },
    });
    return toProjectPlanDTO(updated);
  });
}

/**
 * "Faltou algo" — devolve o plano de IN_REVIEW pra IN_PROGRESS, liberando
 * criação de tarefas novas. NÃO reabre as Tasks já concluídas (essas
 * continuam somente-leitura por regra própria de `updateTask`/`moveTask`,
 * inalterada aqui) — trabalho adicional é sempre Task NOVA. Só aceita a
 * partir de IN_REVIEW: rejeita se já IN_PROGRESS (nada a fazer) ou já
 * APPROVED (aprovação é definitiva nesta entrega — sem mecanismo de
 * reabertura/correção de plano aprovado).
 */
export async function requestMoreWorkOnProjectPlan(
  id: string,
  actorId?: string,
): Promise<ProjectPlanDTO> {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpace();

  return prisma.$transaction(async (tx) => {
    await acquireProjectPlanLock(tx, tenantId, id);
    const plan = await tx.projectPlan.findFirst({
      where: { id, tenantId, space: space.id, deletedAt: null },
    });
    if (!plan) throw new NotFoundError("Planejamento não encontrado");
    if (plan.status === "APPROVED") {
      throw new ConflictError(
        "Planejamento já aprovado — não é possível reabrir nesta versão.",
      );
    }
    if (plan.status !== "IN_REVIEW") {
      throw new ConflictError("Planejamento já está em andamento.");
    }

    const updated = await tx.projectPlan.update({
      where: { id },
      data: { status: "IN_PROGRESS" },
    });
    await logInfo({
      scope: "planejamentos",
      action: "project-plan-more-work",
      message: "Planejamento devolvido para andamento ('Faltou algo').",
      tenantId,
      space: space.id,
      userId: actorId,
      metadata: { projectPlanId: id },
    });
    return toProjectPlanDTO(updated);
  });
}

// ---------------------------------------------------------------------------
// Criação de projeto (Fase C) — manual, de reunião ou de chamado
// ---------------------------------------------------------------------------

export interface CreateProjectPlanInput {
  name: string;
  objective?: string | null;
  complexity?: ProjectComplexity | null;
  startDate: Date;
  endDate: Date;
  /** Horas de planejamento (minutos). Ausente = default da configuração. */
  planningMinutes?: number | null;
  /** Reserva de correção do Beta (minutos). Ausente = default. */
  betaReserveMinutes?: number | null;
  /**
   * Chamado que ORIGINOU o projeto (origin TICKET). Gravado no MESMO insert
   * do projeto e das etapas: nunca existe projeto de chamado sem a origem.
   * Quem chama valida o chamado no tenant/espaço antes.
   */
  originTicketId?: string | null;
  /**
   * Tarefas iniciais (Fase C2.2) — CÓPIA já revisada pelo usuário, nunca uma
   * referência ao template: mudar o template depois não mexe neste projeto.
   * Cada uma nasce na etapa do seu `stageCode`.
   */
  tasks?: readonly TemplateTaskInput[];
  /** Template de origem — referência histórica, sem vínculo vivo. */
  sourceTemplateId?: string | null;
}

/**
 * Cria um projeto com as etapas do template, em UMA transação.
 *
 * `origin` é obrigatório e explícito: o default MEETING do schema existe só
 * para o backfill das linhas antigas, e deixar o caminho de criação confiar
 * nele marcaria projeto manual como se tivesse vindo de reunião.
 *
 * As horas de planejamento e a reserva do Beta ficam CONGELADAS nas etapas
 * PLANNING e BETA — mudar a configuração depois não repreça projeto criado.
 */
export async function createProjectPlan(
  input: CreateProjectPlanInput,
  origin: ProjectPlanOrigin,
  actorId?: string,
  spaceOverride?: SpaceId,
): Promise<ProjectPlanDTO> {
  const tenantId = await getCurrentTenantId();
  const space = spaceOverride ?? (await getActiveSpace()).id;
  const settings = await getPricingSettings(space);

  const planningMinutes =
    input.planningMinutes ?? settings.planningDefaultMinutes;
  const erro = validatePlanningMinutes(
    planningMinutes,
    settings.planningMaxMinutes,
  );
  if (erro) throw new BadRequestError(erro);

  // Teto por tarefa: o cliente manda o tempo FINAL, então o limite
  // configurado é reconferido aqui — botão desabilitado não é validação.
  for (const task of input.tasks ?? []) {
    const limite = assertEstimateWithinLimit(
      task.estimatedMinutes,
      settings.taskEstimateMaxMinutes,
      task.title,
    );
    if (limite) throw new BadRequestError(limite);
  }

  const stages = buildDefaultStages(settings, {
    planningMinutes,
    betaReserveMinutes: input.betaReserveMinutes ?? undefined,
  });

  // Projeto + etapas + tarefas do modelo em UMA transação: se qualquer parte
  // falhar, não sobra projeto meio populado (§19).
  const created = await prisma.$transaction(async (tx) => {
    const plan = await tx.projectPlan.create({
      data: {
        tenantId,
        space,
        origin,
        originTicketId: input.originTicketId ?? null,
        sourceTemplateId: input.sourceTemplateId ?? null,
        name: input.name,
        objective: input.objective ?? null,
        complexity: input.complexity ?? null,
        startDate: input.startDate,
        endDate: input.endDate,
        plannedEstimatedMinutes: planningMinutes,
        createdById: actorId ?? null,
        stages: {
          create: stages.map((stage) => ({
            tenantId,
            space,
            code: stage.code,
            label: stage.label,
            position: stage.position,
            estimatedMinutes: stage.estimatedMinutes,
            createdById: actorId ?? null,
          })),
        },
      },
    });

    if (input.tasks?.length) {
      const created = await tx.projectPlanStage.findMany({
        where: { projectPlanId: plan.id },
        select: { id: true, code: true },
      });
      const stageIdByCode = new Map(created.map((s) => [s.code, s.id]));
      const status = getSpace(space).board.defaultStatus;
      // Fim da coluna do board, como em `createTask`.
      const base = await tx.task.count({
        where: { tenantId, space, status, deletedAt: null },
      });
      await tx.task.createMany({
        data: input.tasks.map((task, index) => ({
          tenantId,
          space,
          title: task.title,
          description: task.description ?? null,
          status,
          position: base + index,
          estimatedMinutes: task.estimatedMinutes || null,
          // SNAPSHOT: complexidade de referência da tarefa (override
          // individual, senão a do projeto) e o tempo final, congelados aqui.
          complexity: task.complexity ?? input.complexity ?? null,
          projectPlanId: plan.id,
          projectName: plan.name,
          projectPlanStageId: stageIdByCode.get(task.stageCode) ?? null,
          requiredForStageCompletion: task.requiredForStageCompletion,
          createdById: actorId ?? null,
        })),
      });
    }
    return plan;
  });

  await logInfo({
    scope: "planejamentos",
    action: "project-plan-created",
    message: `Projeto criado (origem ${origin}).`,
    tenantId,
    space,
    userId: actorId,
    metadata: {
      projectPlanId: created.id,
      origin,
      taskCount: input.tasks?.length ?? 0,
      sourceTemplateId: input.sourceTemplateId ?? null,
    },
  });

  return toProjectPlanDTO(created);
}

// ---------------------------------------------------------------------------
// Transição de etapa (Fase C §5) — ponto ÚNICO de avanço
// ---------------------------------------------------------------------------

export interface CompleteStageResult {
  plan: ProjectPlanDTO;
  completedCode: ProjectPlanStageCode;
  startedCode: ProjectPlanStageCode | null;
  /** Janela de garantia, quando a conclusão do Beta acabou de iniciá-la. */
  warrantyStartedAt: Date | null;
}

/**
 * Conclui a etapa ATUAL do projeto e inicia a seguinte.
 *
 * Único caminho de avanço: o frontend nunca escreve `status`/`completedAt` de
 * etapa direto. A ordem é validada por `planStageTransition` (função pura) e
 * a gravação acontece sob o MESMO advisory lock do ciclo de vida do plano —
 * dois cliques em "concluir etapa" não avançam duas etapas.
 *
 * Concluir o BETA congela `warrantyDaysSnapshot` a partir da configuração
 * vigente NAQUELE momento. É o que impede uma mudança futura de
 * `warrantyDefaultDays` de encurtar a garantia já prometida.
 */
export async function completeProjectPlanStage(
  planId: string,
  code: ProjectPlanStageCode,
  actorId?: string,
): Promise<CompleteStageResult> {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpace();
  const settings = await getPricingSettings(space.id);

  return prisma.$transaction(async (tx) => {
    await acquireProjectPlanLock(tx, tenantId, planId);

    const plan = await tx.projectPlan.findFirst({
      where: { id: planId, tenantId, space: space.id, deletedAt: null },
      include: { stages: { where: { deletedAt: null } } },
    });
    if (!plan) throw new NotFoundError("Projeto não encontrado");

    const decision = planStageTransition(
      plan.stages.map((s) => ({
        code: s.code,
        status: s.status,
        completedAt: s.completedAt,
      })),
      code,
    );
    if (!decision.ok) {
      throw new ConflictError(STAGE_TRANSITION_MESSAGES[decision.error]);
    }

    // Gate (C2.2): tarefas PLANEJADAS obrigatórias da etapa, ainda abertas.
    // Mesmo filtro de `stageGateBlockers` — tarefa de chamado, auxiliar ou
    // cancelada nunca trava. Lido SOB o lock: concluir a última obrigatória
    // e avançar em paralelo não passa por uma leitura velha.
    const completing = plan.stages.find(
      (s) => s.code === decision.plan.completeCode,
    );
    if (completing) {
      const blockerWhere: Prisma.TaskWhereInput = {
        tenantId,
        space: space.id,
        projectPlanId: planId,
        projectPlanStageId: completing.id,
        ticketId: null,
        deletedAt: null,
        requiredForStageCompletion: true,
        status: { notIn: [...space.board.doneStatuses, "CANCELLED"] },
      };
      const [count, blockers] = await Promise.all([
        tx.task.count({ where: blockerWhere }),
        tx.task.findMany({
          where: blockerWhere,
          orderBy: [{ position: "asc" }, { createdAt: "asc" }],
          take: STAGE_GATE_TITLES_LIMIT,
          select: { title: true },
        }),
      ]);
      if (count > 0) {
        throw new StageGateBlockedError({
          count,
          titles: blockers.map((b) => b.title),
        });
      }
    }

    const now = new Date();
    await tx.projectPlanStage.updateMany({
      where: { projectPlanId: planId, code: decision.plan.completeCode },
      data: { status: "DONE", completedAt: now },
    });

    if (decision.plan.startCode) {
      // `startedAt` só na PRIMEIRA vez: reabrir uma etapa não deve reescrever
      // quando o trabalho começou de verdade.
      await tx.projectPlanStage.updateMany({
        where: {
          projectPlanId: planId,
          code: decision.plan.startCode,
          startedAt: null,
        },
        data: { status: "IN_PROGRESS", startedAt: now },
      });
      await tx.projectPlanStage.updateMany({
        where: {
          projectPlanId: planId,
          code: decision.plan.startCode,
          status: "PENDING",
        },
        data: { status: "IN_PROGRESS" },
      });
    }

    const updated = await tx.projectPlan.update({
      where: { id: planId },
      data: decision.plan.startsWarranty
        ? // Congela os dias de garantia AGORA. `??` preserva um snapshot já
          // existente, para o caso de o Beta ser reconcluído.
          {
            warrantyDaysSnapshot:
              plan.warrantyDaysSnapshot ?? settings.warrantyDefaultDays,
          }
        : {},
    });

    await tx.projectPlanStageTransition.create({
      data: {
        tenantId,
        space: space.id,
        projectPlanId: planId,
        kind: "FORWARD",
        fromCode: decision.plan.completeCode,
        toCode: decision.plan.startCode,
        actorId: actorId ?? null,
        createdAt: now,
      },
    });

    await logInfo({
      scope: "planejamentos",
      action: "project-plan-stage-completed",
      message: `Etapa ${decision.plan.completeCode} concluída.`,
      tenantId,
      space: space.id,
      userId: actorId,
      metadata: {
        projectPlanId: planId,
        completed: decision.plan.completeCode,
        started: decision.plan.startCode,
        startsWarranty: decision.plan.startsWarranty,
      },
    });

    return {
      plan: toProjectPlanDTO(updated),
      completedCode: decision.plan.completeCode,
      startedCode: decision.plan.startCode,
      warrantyStartedAt: decision.plan.startsWarranty ? now : null,
    };
  });
}

// ---------------------------------------------------------------------------
// Retorno de etapa, inicialização de legado e histórico (Fase C2.2)
// ---------------------------------------------------------------------------

export interface RevertStageResult {
  reopenedCode: ProjectPlanStageCode;
  resetCode: ProjectPlanStageCode | null;
}

/**
 * Volta o projeto UMA etapa, com justificativa obrigatória.
 *
 * Mesmo lock e mesmo escopo do avanço. A etapa reaberta perde a data de
 * conclusão (a data antiga fica na trilha); a etapa atual volta a pendente
 * mas mantém `startedAt` — quando o trabalho começou de verdade não muda.
 *
 * Voltar da Garantia para o Beta apaga a conclusão do Beta: a janela de
 * garantia deixa de existir até o Beta ser concluído de novo. Os dias
 * congelados (`warrantyDaysSnapshot`) ficam preservados, e chamados já
 * classificados guardam o próprio snapshot — nada cobrado muda aqui.
 */
export async function revertProjectPlanStage(
  planId: string,
  code: ProjectPlanStageCode,
  reason: string,
  actorId?: string,
): Promise<RevertStageResult> {
  const justification = normalizeRevertReason(reason);
  if (!justification) {
    throw new BadRequestError("Informe a justificativa para voltar a etapa.");
  }
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpace();

  return prisma.$transaction(async (tx) => {
    await acquireProjectPlanLock(tx, tenantId, planId);

    const plan = await tx.projectPlan.findFirst({
      where: { id: planId, tenantId, space: space.id, deletedAt: null },
      include: { stages: { where: { deletedAt: null } } },
    });
    if (!plan) throw new NotFoundError("Projeto não encontrado");

    const decision = planStageRevert(
      plan.stages.map((s) => ({
        code: s.code,
        status: s.status,
        completedAt: s.completedAt,
      })),
      code,
    );
    if (!decision.ok) {
      throw new ConflictError(STAGE_REVERT_MESSAGES[decision.error]);
    }

    const reopen = plan.stages.find((s) => s.code === decision.plan.reopenCode);
    const now = new Date();
    await tx.projectPlanStage.updateMany({
      where: { projectPlanId: planId, code: decision.plan.reopenCode },
      data: {
        status: "IN_PROGRESS",
        completedAt: null,
        ...(reopen?.startedAt ? {} : { startedAt: now }),
      },
    });
    if (decision.plan.resetCode) {
      await tx.projectPlanStage.updateMany({
        where: { projectPlanId: planId, code: decision.plan.resetCode },
        data: { status: "PENDING" },
      });
    }

    await tx.projectPlanStageTransition.create({
      data: {
        tenantId,
        space: space.id,
        projectPlanId: planId,
        kind: "BACKWARD",
        fromCode: decision.plan.fromCompleted ? null : code,
        toCode: decision.plan.reopenCode,
        reason: justification,
        reopenedCompletedAt: reopen?.completedAt ?? null,
        actorId: actorId ?? null,
        createdAt: now,
      },
    });

    await logInfo({
      scope: "planejamentos",
      action: "project-plan-stage-reverted",
      message: `Etapa ${decision.plan.reopenCode} reaberta.`,
      tenantId,
      space: space.id,
      userId: actorId,
      metadata: {
        projectPlanId: planId,
        reopened: decision.plan.reopenCode,
        reset: decision.plan.resetCode,
      },
    });

    return {
      reopenedCode: decision.plan.reopenCode,
      resetCode: decision.plan.resetCode,
    };
  });
}

/**
 * Cria as 7 etapas padrão num projeto LEGADO (anterior às etapas), todas
 * pendentes — o mesmo estado de um projeto recém-criado. Não adivinha em que
 * etapa o projeto "estaria": quem sabe avança pelo fluxo normal, e cada
 * avanço fica na trilha. Estimativas das etapas vêm da configuração vigente
 * (é o primeiro snapshot desse projeto).
 *
 * Só roda em projeto SEM etapa nenhuma (nem apagada): repetir o clique ou
 * chamar em projeto já inicializado é recusado, nunca duplica.
 */
export async function initializeProjectPlanStages(
  planId: string,
  actorId?: string,
): Promise<{ stageCount: number }> {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpace();
  const settings = await getPricingSettings(space.id);

  return prisma.$transaction(async (tx) => {
    await acquireProjectPlanLock(tx, tenantId, planId);
    const plan = await tx.projectPlan.findFirst({
      where: { id: planId, tenantId, space: space.id, deletedAt: null },
      select: { id: true, _count: { select: { stages: true } } },
    });
    if (!plan) throw new NotFoundError("Projeto não encontrado");
    if (plan._count.stages > 0) {
      throw new ConflictError("Este projeto já tem etapas.");
    }

    const stages = buildDefaultStages(settings);
    await tx.projectPlanStage.createMany({
      data: stages.map((stage) => ({
        tenantId,
        space: space.id,
        projectPlanId: planId,
        code: stage.code,
        label: stage.label,
        position: stage.position,
        estimatedMinutes: stage.estimatedMinutes,
        createdById: actorId ?? null,
      })),
    });
    await tx.projectPlanStageTransition.create({
      data: {
        tenantId,
        space: space.id,
        projectPlanId: planId,
        kind: "INITIALIZE",
        fromCode: null,
        toCode: stages[0]?.code ?? null,
        actorId: actorId ?? null,
      },
    });

    await logInfo({
      scope: "planejamentos",
      action: "project-plan-stages-initialized",
      message: "Etapas padrão criadas em projeto legado.",
      tenantId,
      space: space.id,
      userId: actorId,
      metadata: { projectPlanId: planId },
    });
    return { stageCount: stages.length };
  });
}

export interface ProjectStageTransitionDTO {
  id: string;
  kind: "FORWARD" | "BACKWARD" | "INITIALIZE";
  fromCode: ProjectPlanStageCode | null;
  toCode: ProjectPlanStageCode | null;
  reason: string | null;
  actorName: string | null;
  createdAt: string;
}

/** Histórico de transições (mais recente primeiro), nomes em lote. */
export async function listProjectStageTransitions(input: {
  projectPlanId: string;
  tenantId: string;
  space: string;
  take?: number;
}): Promise<ProjectStageTransitionDTO[]> {
  const rows = await prisma.projectPlanStageTransition.findMany({
    where: {
      projectPlanId: input.projectPlanId,
      tenantId: input.tenantId,
      space: input.space,
    },
    orderBy: { createdAt: "desc" },
    take: input.take ?? 50,
  });
  const actorIds = [
    ...new Set(rows.map((r) => r.actorId).filter((v): v is string => !!v)),
  ];
  const users = actorIds.length
    ? await prisma.user.findMany({
        where: { id: { in: actorIds } },
        select: { id: true, name: true },
      })
    : [];
  const nameById = new Map(users.map((u) => [u.id, u.name]));
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    fromCode: r.fromCode,
    toCode: r.toCode,
    reason: r.reason,
    actorName: r.actorId ? (nameById.get(r.actorId) ?? null) : null,
    createdAt: r.createdAt.toISOString(),
  }));
}

/**
 * Classifica uma tarefa PLANEJADA existente: etapa (ou "sem etapa") e se é
 * obrigatória para concluir a etapa. É a classificação manual das tarefas
 * antigas — nada é inferido pelo título.
 *
 * Tarefa de chamado é recusada (nunca entra no gate); etapa precisa ser DESTE
 * projeto; tarefa sem etapa não pode ser obrigatória (não haveria etapa para
 * travar).
 */
export async function classifyProjectTask(
  input: {
    projectPlanId: string;
    taskId: string;
    projectPlanStageId?: string | null;
    requiredForStageCompletion?: boolean;
  },
  actorId?: string,
): Promise<{
  projectPlanStageId: string | null;
  requiredForStageCompletion: boolean;
}> {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpace();

  return prisma.$transaction(async (tx) => {
    await acquireProjectPlanLock(tx, tenantId, input.projectPlanId);
    const task = await tx.task.findFirst({
      where: {
        id: input.taskId,
        projectPlanId: input.projectPlanId,
        tenantId,
        space: space.id,
        deletedAt: null,
      },
      select: {
        ticketId: true,
        projectPlanStageId: true,
        requiredForStageCompletion: true,
      },
    });
    if (!task) throw new NotFoundError("Tarefa não encontrada neste projeto.");
    if (task.ticketId) {
      throw new BadRequestError(
        "Tarefa de chamado não é classificada em etapa planejada.",
      );
    }

    const stageId =
      input.projectPlanStageId === undefined
        ? task.projectPlanStageId
        : input.projectPlanStageId;
    if (stageId) {
      const stage = await tx.projectPlanStage.findFirst({
        where: {
          id: stageId,
          projectPlanId: input.projectPlanId,
          tenantId,
          space: space.id,
          deletedAt: null,
        },
        select: { id: true },
      });
      if (!stage) {
        throw new BadRequestError(
          "Etapa inválida: não pertence a este projeto.",
        );
      }
    }
    const required = stageId
      ? (input.requiredForStageCompletion ?? task.requiredForStageCompletion)
      : false;

    await tx.task.update({
      where: { id: input.taskId },
      data: {
        projectPlanStageId: stageId ?? null,
        requiredForStageCompletion: required,
      },
    });
    await logInfo({
      scope: "planejamentos",
      action: "project-task-classified",
      message: "Tarefa do projeto classificada.",
      tenantId,
      space: space.id,
      userId: actorId,
      metadata: {
        projectPlanId: input.projectPlanId,
        taskId: input.taskId,
        projectPlanStageId: stageId ?? null,
        requiredForStageCompletion: required,
      },
    });
    return {
      projectPlanStageId: stageId ?? null,
      requiredForStageCompletion: required,
    };
  });
}
