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

import { prisma } from "@backend/lib/prisma";
import type {
  Prisma,
  ProjectPlan,
  ProjectComplexity,
  ProjectPlanOrigin,
  ProjectPlanStageCode,
  ProjectPlanStageTransitionKind,
  TaskStageOutcome,
  TaskStatus,
} from "@prisma/client";
import {
  BadRequestError,
  NotFoundError,
  ConflictError,
} from "@backend/lib/api";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { getActiveSpace } from "@backend/lib/spaces/server";
import {
  getSpace,
  type SpaceConfig,
  type SpaceId,
} from "@backend/lib/spaces/config";
import { logInfo, logWarn } from "@backend/lib/observability/logger";
import {
  summarizeTaskStatuses,
  planPendingCount,
} from "@backend/lib/relatorios/calc";
// Tipo apenas (sem valor em runtime) — `reunioes/types.ts` não importa nada
// deste módulo, então isso não fecha ciclo nenhum.
import type { ProjectPlanDTO } from "@backend/lib/reunioes/types";
import { getPricingSettings } from "@backend/lib/precifica/repository";
import { acquireTaskStatusLock } from "@backend/lib/tarefas/status-lock";
import {
  STAGE_OUTCOME_ALLOWED,
  STAGE_VERDICT_FROZEN_MESSAGE,
  buildDefaultStages,
  isStageVerdictFrozen,
  validatePlanningMinutes,
} from "./stages";
import { assertEstimateWithinLimit, type TemplateTaskInput } from "./templates";
import {
  PROJECT_CANCELLED_MESSAGE,
  STAGE_REVERT_MESSAGES,
  STAGE_TRANSITION_MESSAGES,
  StageGateBlockedError,
  currentStage as currentStageOf,
  normalizeRevertReason,
  projectCancellationError,
  planStageRevert,
  planStageTransition,
  STAGE_GATE_TASK_ORDER,
  STAGE_GATE_TASK_SELECT,
  planVerdictGateBlockers,
  stageGateBlockers,
  summarizeStageGate,
} from "./stage-flow";
import {
  BACKLOG_DEFINITION_REQUIRED_MESSAGE,
  backlogDefinitionGaps,
} from "./backlog-gate";
import {
  PLANNING_APPROVAL_REQUIRED_MESSAGE,
  PLANNING_APPROVAL_REVISION_MISMATCH_MESSAGE,
  PLANNING_CLIENT_APPROVAL_PENDING_MESSAGE,
  approvalSnapshotClientMatches,
  planningApprovalAllowsDevelopment,
  planningApprovalGateApplies,
} from "./planning-approval-rules";
import { planningRevisionBumpApplies } from "./planning-lifecycle";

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
    betaEndsAt: p.betaEndsAt ? p.betaEndsAt.toISOString() : null,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
    deletedAt: p.deletedAt ? p.deletedAt.toISOString() : null,
  };
}

/**
 * Cliente do projeto (Rodada 3) — precisa pertencer ao MESMO tenant + space
 * do projeto, e não estar soft-deletado. Mesmo formato de
 * `assertClientInSpace` em `lib/tarefas/repository.ts` (idêntica regra: não
 * gateia por `Client.status`, um cliente pausado depois de já vinculado não
 * invalida o projeto) — reescrito aqui em vez de importado de lá porque
 * `tarefas/repository.ts` já importa DESTE arquivo
 * (`maybeAdvanceProjectPlanToReview`/`acquireProjectPlanLock`); importar no
 * sentido contrário fecharia um ciclo. `null`/`undefined` sempre passa
 * (projeto interno é válido).
 */
export async function assertClientBelongsToSpace(
  clientId: string | null | undefined,
  tenantId: string,
  space: string,
): Promise<void> {
  if (!clientId) return;
  const found = await prisma.client.findFirst({
    where: { id: clientId, tenantId, space, deletedAt: null },
    select: { id: true },
  });
  if (!found) {
    throw new BadRequestError("Cliente inválido: não pertence a este espaço.");
  }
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
 * Mudança material no planejamento (definição, riscos, dependências ou Task
 * planejada): incrementa `planningRevision` e volta a aprovação para DRAFT —
 * a aprovação da revision anterior deixa de liberar o DEVELOPMENT. Sob o
 * lock do plano, na MESMA transação da escrita que a causou: responder o
 * link concorrentemente serializa aqui e cai no revision mismatch.
 * Só age em BACKLOG/PLANNING com algo já apresentado (ver
 * `planningRevisionBumpApplies`) — alteração operacional após o
 * DEVELOPMENT não mexe na aprovação.
 */
export async function bumpPlanningRevision(
  tx: Prisma.TransactionClient,
  tenantId: string,
  projectPlanId: string,
): Promise<boolean> {
  await acquireProjectPlanLock(tx, tenantId, projectPlanId);
  const plan = await tx.projectPlan.findFirst({
    where: { id: projectPlanId, tenantId, deletedAt: null },
    select: { planningApprovalStatus: true },
  });
  if (!plan) return false;
  const current = await tx.projectPlanStage.findFirst({
    where: { projectPlanId, deletedAt: null, status: "IN_PROGRESS" },
    orderBy: { position: "asc" },
    select: { code: true },
  });
  if (
    !planningRevisionBumpApplies({
      currentStageCode: current?.code ?? null,
      approvalStatus: plan.planningApprovalStatus,
    })
  ) {
    return false;
  }
  await tx.projectPlan.update({
    where: { id: projectPlanId },
    data: {
      planningRevision: { increment: 1 },
      planningApprovalStatus: "DRAFT",
    },
  });
  return true;
}

/** Etapas com veredito estruturado (QA/BETA), derivadas do mapa único. */
const VERDICT_STAGE_CODES = Object.keys(
  STAGE_OUTCOME_ALLOWED,
) as ProjectPlanStageCode[];

/**
 * Blockers de QA/Beta do projeto (Rodada 4, §11) — o que impede a entrada
 * automática em IN_REVIEW e a aprovação. Sempre chamada SOB o lock do
 * plano. Só obrigatórias planejadas entram na consulta: as demais nunca
 * pesam no gate, nem como reteste.
 */
async function loadPlanVerdictBlockers(
  tx: Prisma.TransactionClient,
  tenantId: string,
  projectPlanId: string,
  space: SpaceId,
) {
  const stages = await tx.projectPlanStage.findMany({
    where: {
      projectPlanId,
      tenantId,
      space,
      deletedAt: null,
      code: { in: VERDICT_STAGE_CODES },
    },
    select: { id: true, code: true },
  });
  if (stages.length === 0) return [];
  const tasks = await tx.task.findMany({
    where: {
      tenantId,
      space,
      projectPlanId,
      projectPlanStageId: { in: stages.map((s) => s.id) },
      ticketId: null,
      deletedAt: null,
      requiredForStageCompletion: true,
    },
    orderBy: STAGE_GATE_TASK_ORDER,
    select: STAGE_GATE_TASK_SELECT,
  });
  return planVerdictGateBlockers(
    stages,
    tasks,
    getSpace(space).board.doneStatuses,
  );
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
): Promise<boolean> {
  await acquireProjectPlanLock(tx, tenantId, projectPlanId);

  const plan = await tx.projectPlan.findFirst({
    where: { id: projectPlanId, tenantId, deletedAt: null },
    select: { status: true, space: true },
  });
  if (!plan || plan.status !== "IN_PROGRESS") return false;

  const doneStatuses = getSpace(plan.space as SpaceId).board.doneStatuses;
  const [statusGroups, taskCount] = await Promise.all([
    tx.task.groupBy({
      by: ["status"],
      where: { projectPlanId, deletedAt: null },
      _count: { _all: true },
    }),
    tx.task.count({ where: { projectPlanId, deletedAt: null } }),
  ]);
  if (taskCount === 0) return false; // plano sem tarefas — nada a revisar ainda

  const { done, cancelled } = summarizeTaskStatuses(
    statusGroups,
    doneStatuses,
    taskCount,
  );
  const pending = planPendingCount(taskCount, done, cancelled);
  if (pending > 0 || done === 0) return false;
  // Rodada 4, §11: "tudo concluído" não basta em QA/Beta — concluída sem
  // resultado, reprovada ou com ajustes ainda trava. Ficar em IN_PROGRESS é
  // o que permite criar o reteste (Task nova só entra em plano em
  // andamento) — sem isto, REJECTED levava a IN_REVIEW e travava o fluxo.
  const verdictBlockers = await loadPlanVerdictBlockers(
    tx,
    tenantId,
    projectPlanId,
    plan.space as SpaceId,
  );
  if (verdictBlockers.length > 0) return false;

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
  return true;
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

  const approved = await prisma.$transaction(async (tx) => {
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
    // Rodada 4, §11: o gate é revalidado aqui, com a MESMA resolução da
    // entrada em revisão — cobre plano que entrou em IN_REVIEW antes desta
    // regra existir. O caminho de saída é "Faltou algo" + reteste.
    const verdictBlockers = await loadPlanVerdictBlockers(
      tx,
      tenantId,
      id,
      space.id,
    );
    if (verdictBlockers.length > 0) {
      const n = verdictBlockers.length;
      throw new ConflictError(
        n === 1
          ? "Não é possível aprovar: há 1 teste/validação obrigatória de QA/Beta sem aprovação."
          : `Não é possível aprovar: há ${n} testes/validações obrigatórias de QA/Beta sem aprovação.`,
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

  void import("./project-email-notify").then(({ notifyProjectApproved }) =>
    notifyProjectApproved({
      tenantId,
      space: space.id,
      projectPlanId: approved.id,
      projectName: approved.name,
    }),
  );

  return approved;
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
  /** Cliente do projeto (Rodada 3) — opcional; `null`/ausente = projeto
   *  interno. Validado pelo CALLER (`assertClientBelongsToSpace` abaixo)
   *  antes de chegar aqui — mesmo padrão de `originTicketId`. */
  clientId?: string | null;
  objective?: string | null;
  problemStatement?: string | null;
  description?: string | null;
  scopeIn?: string | null;
  scopeOut?: string | null;
  executionStrategy?: string | null;
  initialEstimateMinutes?: number | null;
  complexity?: ProjectComplexity | null;
  startDate: Date;
  endDate: Date;
  /** Horas de planejamento (minutos). Ausente = default da configuração. */
  planningMinutes?: number | null;
  /** Reserva de correção do Beta (minutos). Ausente = default. */
  betaReserveMinutes?: number | null;
  betaActive?: boolean;
  betaDays?: number | null;
  betaMonitoringFeeCents?: number | null;
  warrantyDays?: number | null;
  extendedWarrantyFeeCents?: number | null;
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
   * Na abertura nova (BACKLOG) preferir omitir — Tasks entram no PLANNING.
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
        clientId: input.clientId ?? null,
        objective: input.objective ?? null,
        problemStatement: input.problemStatement ?? null,
        description: input.description ?? null,
        scopeIn: input.scopeIn ?? null,
        scopeOut: input.scopeOut ?? null,
        executionStrategy: input.executionStrategy ?? null,
        initialEstimateMinutes: input.initialEstimateMinutes ?? null,
        complexity: input.complexity ?? null,
        startDate: input.startDate,
        endDate: input.endDate,
        plannedEstimatedMinutes: planningMinutes,
        // Ciclo novo: só quando o caller passa betaDays/warrantyDays
        // (workspace). Meeting/testes legacy omitidos → gates não aplicam.
        ...(input.betaActive !== undefined
          ? { betaActive: input.betaActive }
          : {}),
        ...(input.betaDays !== undefined ? { betaDays: input.betaDays } : {}),
        ...(input.betaMonitoringFeeCents !== undefined
          ? { betaMonitoringFeeCents: input.betaMonitoringFeeCents }
          : {}),
        ...(input.warrantyDays !== undefined
          ? { warrantyDays: input.warrantyDays }
          : {}),
        ...(input.extendedWarrantyFeeCents !== undefined
          ? { extendedWarrantyFeeCents: input.extendedWarrantyFeeCents }
          : {}),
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

  if (created.clientId) {
    void import("./project-email-notify").then(({ notifyProjectCreated }) =>
      notifyProjectCreated({
        tenantId,
        space,
        projectPlanId: created.id,
        projectName: created.name,
        objective: created.objective,
        complexity: created.complexity,
        openedAt: created.createdAt,
        clientId: created.clientId,
      }),
    );
  }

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
  /** Momento em que a etapa concluída foi gravada (idempotência de e-mail). */
  stageCompletedAt: Date;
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

  const result = await prisma.$transaction(async (tx) => {
    await acquireProjectPlanLock(tx, tenantId, planId);
    return completeProjectPlanStageInTx(
      tx,
      { tenantId, space, warrantyDefaultDays: settings.warrantyDefaultDays },
      planId,
      code,
      { actorId },
    );
  });

  if (
    result.completedCode === "QA" ||
    result.completedCode === "BETA" ||
    result.completedCode === "WARRANTY"
  ) {
    void import("./project-email-notify").then(
      ({ notifyProjectStageCompleted }) =>
        notifyProjectStageCompleted({
          tenantId,
          space: space.id,
          projectPlanId: result.plan.id,
          projectName: result.plan.name,
          stageCode: result.completedCode,
          completedAt: result.stageCompletedAt,
        }),
    );
  }

  // Fim do Beta: documentação do projeto (PDF na aba Arquivos + e-mail ao
  // Client). Depois do commit e sem await — falha ali nunca desfaz isto.
  if (result.completedCode === "BETA") {
    void import("./project-documentation-delivery").then(
      ({ deliverProjectDocumentation }) =>
        deliverProjectDocumentation({
          tenantId,
          space: space.id,
          projectPlanId: result.plan.id,
          betaCompletedAt: result.stageCompletedAt,
          actorId: actorId ?? null,
        }),
    );
  }

  return result;
}

export interface StageCompletionScope {
  tenantId: string;
  space: SpaceConfig;
  warrantyDefaultDays: number;
}

/**
 * Corpo transacional de `completeProjectPlanStage` — mesmas regras, gates e
 * trilha. O chamador já detém `acquireProjectPlanLock` NESTA transação; é
 * por aqui que a aprovação do Client conclui o PLANNING atomicamente (o gate
 * de aprovação continua conferido, já com a resposta gravada).
 * `reason` vai para a trilha da transição.
 */
export async function completeProjectPlanStageInTx(
  tx: Prisma.TransactionClient,
  scope: StageCompletionScope,
  planId: string,
  code: ProjectPlanStageCode,
  opts: { actorId?: string; reason?: string } = {},
): Promise<CompleteStageResult> {
  const { tenantId, space } = scope;
  const { actorId } = opts;
  const plan = await tx.projectPlan.findFirst({
    where: { id: planId, tenantId, space: space.id, deletedAt: null },
    include: { stages: { where: { deletedAt: null } } },
  });
  if (!plan) throw new NotFoundError("Projeto não encontrado");
  if (plan.cancelledAt) throw new ConflictError(PROJECT_CANCELLED_MESSAGE);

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

  // Gate (C2.2; QA/Beta na Rodada 4): decidido por `stageGateBlockers`,
  // a função única do gate — tarefa de chamado, auxiliar ou cancelada
  // nunca trava; em QA/Beta só a ponta vigente de cada cadeia de reteste
  // conta, e ela precisa estar concluída + APPROVED. Lido SOB o lock:
  // concluir a última obrigatória e avançar em paralelo não passa por uma
  // leitura velha.
  const completing = plan.stages.find(
    (s) => s.code === decision.plan.completeCode,
  );
  if (completing) {
    const stageTasks = await tx.task.findMany({
      where: {
        tenantId,
        space: space.id,
        projectPlanId: planId,
        projectPlanStageId: completing.id,
        ticketId: null,
        deletedAt: null,
        requiredForStageCompletion: true,
      },
      orderBy: STAGE_GATE_TASK_ORDER,
      select: STAGE_GATE_TASK_SELECT,
    });
    const blockers = stageGateBlockers(
      stageTasks,
      space.board.doneStatuses,
      completing.code,
    );
    if (blockers.length > 0) {
      throw new StageGateBlockedError(
        summarizeStageGate(blockers, completing.code),
      );
    }
  }

  // Gate BACKLOG → PLANNING: definição mínima (só projetos no ciclo novo —
  // `warrantyDays`/`betaDays` gravados na criação). Legacy sem esses campos
  // continua avançando como antes.
  if (
    decision.plan.completeCode === "BACKLOG" &&
    (plan.warrantyDays != null || plan.betaDays != null)
  ) {
    const gaps = backlogDefinitionGaps({
      problemStatement: plan.problemStatement,
      objective: plan.objective,
      description: plan.description,
      scopeIn: plan.scopeIn,
      scopeOut: plan.scopeOut,
      complexity: plan.complexity,
      executionStrategy: plan.executionStrategy,
    });
    if (gaps.length > 0) {
      throw new BadRequestError(BACKLOG_DEFINITION_REQUIRED_MESSAGE);
    }
  }

  // Gate PLANNING → DEVELOPMENT: aprovação do planejamento. Projetos
  // legacy (sem warrantyDays/betaDays) e os já além de PLANNING não
  // são bloqueados retroativamente.
  if (
    decision.plan.completeCode === "PLANNING" &&
    (plan.warrantyDays != null || plan.betaDays != null)
  ) {
    const developmentStage = plan.stages.find((s) => s.code === "DEVELOPMENT");
    const developmentAlreadyStarted = Boolean(
      developmentStage &&
        (developmentStage.status === "DONE" ||
          developmentStage.status === "IN_PROGRESS" ||
          developmentStage.startedAt),
    );
    if (
      planningApprovalGateApplies({
        hasClient: Boolean(plan.clientId),
        completingCode: "PLANNING",
        developmentAlreadyStarted,
      })
    ) {
      const latestApproval = await tx.projectPlanningApproval.findFirst({
        where: {
          projectPlanId: planId,
          tenantId,
          space: space.id,
          status: "APPROVED",
          revision: plan.planningRevision,
          ...(plan.clientId ? { internalRelease: false } : {}),
        },
        orderBy: { respondedAt: "desc" },
        select: { revision: true, snapshot: true },
      });
      const ok = planningApprovalAllowsDevelopment({
        hasClient: Boolean(plan.clientId),
        planningRevision: plan.planningRevision,
        approvalStatus: plan.planningApprovalStatus,
        approvedRevision: latestApproval?.revision ?? null,
        approvedByClient: Boolean(
          latestApproval &&
            approvalSnapshotClientMatches(
              latestApproval.snapshot,
              plan.clientId,
            ),
        ),
      });
      if (!ok) {
        throw new ConflictError(
          plan.clientId
            ? PLANNING_CLIENT_APPROVAL_PENDING_MESSAGE
            : plan.planningApprovalStatus === "APPROVED"
              ? PLANNING_APPROVAL_REVISION_MISMATCH_MESSAGE
              : PLANNING_APPROVAL_REQUIRED_MESSAGE,
        );
      }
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

  // Congela garantia ao sair do Beta; ao ENTRAR no Beta calcula betaEndsAt.
  const planUpdate: Prisma.ProjectPlanUpdateInput = {};
  if (decision.plan.startsWarranty) {
    planUpdate.warrantyDaysSnapshot =
      plan.warrantyDaysSnapshot ??
      plan.warrantyDays ??
      scope.warrantyDefaultDays;
  }
  if (decision.plan.startCode === "BETA" && plan.betaActive !== false) {
    const days = plan.betaDays && plan.betaDays > 0 ? plan.betaDays : 10;
    planUpdate.betaEndsAt = new Date(
      now.getTime() + days * 24 * 60 * 60 * 1000,
    );
  }

  const updated = await tx.projectPlan.update({
    where: { id: planId },
    data: planUpdate,
  });

  await tx.projectPlanStageTransition.create({
    data: {
      tenantId,
      space: space.id,
      projectPlanId: planId,
      kind: "FORWARD",
      fromCode: decision.plan.completeCode,
      toCode: decision.plan.startCode,
      reason: opts.reason ?? null,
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
    stageCompletedAt: now,
  };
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
    if (plan.cancelledAt) throw new ConflictError(PROJECT_CANCELLED_MESSAGE);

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

// ---------------------------------------------------------------------------
// Cancelamento, reativação e exclusão (decisão do proprietário, 2026-10-07)
// ---------------------------------------------------------------------------

export interface CancelProjectResult {
  cancelledAt: Date;
  /** Tarefas planejadas abertas que o cancelamento encerrou. */
  cancelledTaskCount: number;
}

/**
 * Cancela o projeto — só admin (rota), motivo obrigatório. Sob o lock do
 * projeto, numa transação: marca o projeto, cancela as tarefas PLANEJADAS
 * abertas (as de chamado seguem o chamado) e grava a trilha. As etapas ficam
 * como estavam: reativar volta ao mesmo ponto.
 *
 * Cronômetro aberto nessas tarefas fecha DEPOIS do commit, uma transação por
 * tarefa: concluir tarefa pega o lock do timer e depois o do projeto, então
 * pegar projeto → timer aqui abriria espaço para deadlock.
 */
export async function cancelProjectPlan(
  planId: string,
  reason: string,
  actorId?: string,
): Promise<CancelProjectResult> {
  const justification = normalizeRevertReason(reason);
  if (!justification) {
    throw new BadRequestError("Informe o motivo do cancelamento.");
  }
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpace();
  const closedStatuses: TaskStatus[] = [
    ...space.board.doneStatuses,
    "CANCELLED",
  ];

  const { cancelledAt, taskIds } = await prisma.$transaction(async (tx) => {
    await acquireProjectPlanLock(tx, tenantId, planId);
    const plan = await tx.projectPlan.findFirst({
      where: { id: planId, tenantId, space: space.id, deletedAt: null },
      include: { stages: { where: { deletedAt: null } } },
    });
    if (!plan) throw new NotFoundError("Projeto não encontrado");
    const refusal = projectCancellationError("CANCEL", {
      cancelled: plan.cancelledAt != null,
      stages: plan.stages,
    });
    if (refusal) throw new ConflictError(refusal);

    const now = new Date();
    const open = await tx.task.findMany({
      where: {
        tenantId,
        space: space.id,
        projectPlanId: planId,
        ticketId: null,
        deletedAt: null,
        status: { notIn: closedStatuses },
      },
      select: { id: true },
    });
    const ids = open.map((t) => t.id);
    if (ids.length > 0) {
      await tx.task.updateMany({
        where: { id: { in: ids } },
        data: { status: "CANCELLED", cancelledAt: now },
      });
    }

    await tx.projectPlan.update({
      where: { id: planId },
      data: {
        cancelledAt: now,
        cancelReason: justification,
        cancelledById: actorId ?? null,
      },
    });
    await tx.projectPlanStageTransition.create({
      data: {
        tenantId,
        space: space.id,
        projectPlanId: planId,
        kind: "CANCEL",
        fromCode: currentStageOf(plan.stages)?.code ?? null,
        toCode: null,
        reason: justification,
        actorId: actorId ?? null,
        createdAt: now,
      },
    });
    await logInfo({
      scope: "planejamentos",
      action: "project-plan-cancelled",
      message: "Projeto cancelado.",
      tenantId,
      space: space.id,
      userId: actorId,
      metadata: { projectPlanId: planId, cancelledTasks: ids.length },
    });
    return { cancelledAt: now, taskIds: ids };
  });

  await closeTimersOfCancelledTasks(taskIds, { tenantId, space: space.id });
  return { cancelledAt, cancelledTaskCount: taskIds.length };
}

/** Falha aqui não desfaz o cancelamento: o cronômetro pode ser parado à mão. */
async function closeTimersOfCancelledTasks(
  taskIds: string[],
  scope: { tenantId: string; space: string },
): Promise<void> {
  if (taskIds.length === 0) return;
  const running = await prisma.taskActiveSession.findMany({
    where: { taskId: { in: taskIds } },
    select: { taskId: true },
  });
  if (running.length === 0) return;
  // Import dinâmico: tarefas/repository importa este módulo.
  const { closeActiveSessionOnConclusion } = await import(
    "@backend/lib/tarefas/repository"
  );
  for (const { taskId } of running) {
    try {
      await prisma.$transaction((tx) =>
        closeActiveSessionOnConclusion(tx, taskId),
      );
    } catch (error) {
      await logWarn({
        scope: "planejamentos",
        action: "project-plan-cancel-timer",
        message: "Cronômetro de tarefa cancelada não foi fechado.",
        tenantId: scope.tenantId,
        space: scope.space,
        error: error instanceof Error ? error : undefined,
        metadata: { taskId },
      }).catch(() => undefined);
    }
  }
}

/**
 * Reativa um projeto cancelado — volta à etapa em que parou. As tarefas
 * canceladas pelo cancelamento NÃO voltam sozinhas (decisão do proprietário):
 * quem retoma decide o que reabrir.
 */
export async function reactivateProjectPlan(
  planId: string,
  actorId?: string,
): Promise<void> {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpace();

  await prisma.$transaction(async (tx) => {
    await acquireProjectPlanLock(tx, tenantId, planId);
    const plan = await tx.projectPlan.findFirst({
      where: { id: planId, tenantId, space: space.id, deletedAt: null },
      include: { stages: { where: { deletedAt: null } } },
    });
    if (!plan) throw new NotFoundError("Projeto não encontrado");
    const refusal = projectCancellationError("REACTIVATE", {
      cancelled: plan.cancelledAt != null,
      stages: plan.stages,
    });
    if (refusal) throw new ConflictError(refusal);

    const now = new Date();
    await tx.projectPlan.update({
      where: { id: planId },
      data: { cancelledAt: null, cancelReason: null, cancelledById: null },
    });
    await tx.projectPlanStageTransition.create({
      data: {
        tenantId,
        space: space.id,
        projectPlanId: planId,
        kind: "REACTIVATE",
        fromCode: null,
        toCode: currentStageOf(plan.stages)?.code ?? null,
        actorId: actorId ?? null,
        createdAt: now,
      },
    });
    await logInfo({
      scope: "planejamentos",
      action: "project-plan-reactivated",
      message: "Projeto reativado.",
      tenantId,
      space: space.id,
      userId: actorId,
      metadata: { projectPlanId: planId },
    });
  });
}

/**
 * Exclui um projeto CANCELADO. Exclusão lógica (`deletedAt`), como o resto
 * dos módulos: some de todas as listas e do portal, e o histórico (tarefas,
 * horas, chamados, trilha) continua no banco.
 */
export async function deleteCancelledProjectPlan(
  planId: string,
  actorId?: string,
): Promise<void> {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpace();

  await prisma.$transaction(async (tx) => {
    await acquireProjectPlanLock(tx, tenantId, planId);
    const plan = await tx.projectPlan.findFirst({
      where: { id: planId, tenantId, space: space.id, deletedAt: null },
      include: { stages: { where: { deletedAt: null } } },
    });
    if (!plan) throw new NotFoundError("Projeto não encontrado");
    const refusal = projectCancellationError("DELETE", {
      cancelled: plan.cancelledAt != null,
      stages: plan.stages,
    });
    if (refusal) throw new ConflictError(refusal);

    await tx.projectPlan.update({
      where: { id: planId },
      data: { deletedAt: new Date() },
    });
    await logInfo({
      scope: "planejamentos",
      action: "project-plan-deleted",
      message: "Projeto cancelado excluído.",
      tenantId,
      space: space.id,
      userId: actorId,
      metadata: { projectPlanId: planId },
    });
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
      select: {
        id: true,
        cancelledAt: true,
        _count: { select: { stages: true } },
      },
    });
    if (!plan) throw new NotFoundError("Projeto não encontrado");
    if (plan.cancelledAt) throw new ConflictError(PROJECT_CANCELLED_MESSAGE);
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
  kind: ProjectPlanStageTransitionKind;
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
  /** Rodada 3, §8 — reflete o reset quando a etapa mudou. */
  stageOutcome: TaskStageOutcome | null;
}> {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpace();

  return prisma.$transaction(async (tx) => {
    // Mesmo lock e mesma ordem de updateTask/moveTask: a classificação
    // não pode apagar um veredito concluído por uma requisição concorrente.
    await acquireTaskStatusLock(tx, tenantId, input.taskId);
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
        status: true,
        projectPlanStageId: true,
        requiredForStageCompletion: true,
        stageOutcome: true,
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
    // Rodada 4, §6: Task de QA/Beta concluída com veredito (ou obrigatória)
    // é evidência histórica — não troca de etapa (o que, pela regra da
    // Rodada 3 logo abaixo, apagaria o `stageOutcome`) e não deixa de ser
    // obrigatória (o que a tiraria do gate sem aprovação). Vale em qualquer
    // Space.
    const currentStage = task.projectPlanStageId
      ? await tx.projectPlanStage.findFirst({
          where: {
            id: task.projectPlanStageId,
            tenantId,
            space: space.id,
          },
          select: { code: true },
        })
      : null;
    const frozen = isStageVerdictFrozen({
      stageCode: currentStage?.code ?? null,
      isDone: space.board.doneStatuses.includes(task.status),
      stageOutcome: task.stageOutcome,
      required: task.requiredForStageCompletion,
    });
    if (
      frozen &&
      (stageId !== task.projectPlanStageId ||
        (task.requiredForStageCompletion && !required))
    ) {
      throw new ConflictError(STAGE_VERDICT_FROZEN_MESSAGE);
    }
    // Rodada 3, §8: mudou de etapa → zera o veredito estruturado. Nunca
    // tenta "aproveitar" um valor compatível com a etapa nova (ex.: PENDING
    // valeria nos dois) — mais simples de garantir e impossível de carregar
    // "QA aprovado" pra dentro do Beta por engano. Etapa que NÃO mudou
    // (reclassificar só `requiredForStageCompletion`) preserva o que já
    // estava gravado.
    const stageChanged = stageId !== task.projectPlanStageId;
    const stageOutcome = stageChanged ? null : task.stageOutcome;

    await tx.task.update({
      where: { id: input.taskId },
      data: {
        projectPlanStageId: stageId ?? null,
        requiredForStageCompletion: required,
        stageOutcome,
      },
    });
    if (stageChanged || required !== task.requiredForStageCompletion) {
      await bumpPlanningRevision(tx, tenantId, input.projectPlanId);
    }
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
        stageOutcomeReset: stageChanged && task.stageOutcome !== null,
      },
    });
    return {
      projectPlanStageId: stageId ?? null,
      requiredForStageCompletion: required,
      stageOutcome,
    };
  });
}
