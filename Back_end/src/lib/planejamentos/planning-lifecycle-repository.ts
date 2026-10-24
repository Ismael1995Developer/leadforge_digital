/**
 * Persistência do ciclo de vida do planejamento técnico:
 * definição BACKLOG/PLANNING, riscos, dependências, conclusion.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { getActiveSpace } from "@backend/lib/spaces/server";
import { acquireProjectPlanLock, bumpPlanningRevision } from "./repository";
import {
  isMaterialPlanningChange,
  type PlanningDefinitionSnapshot,
  type ProjectDependencyDTO,
  type ProjectLifecycleDTO,
  type ProjectRiskDTO,
} from "./planning-lifecycle";
import {
  buildPlanningEstimate,
  type PlanningEstimate,
} from "./planning-finance";
import { resolveProjectDefaultRate } from "@backend/lib/faturamento-horas/project-rate";
import {
  approvalSnapshotClientMatches,
  clientEmailIsValid,
} from "./planning-approval-rules";

async function scope() {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpace();
  return { tenantId, spaceId: space.id };
}

async function loadPlanOrThrow(
  tx: Prisma.TransactionClient,
  projectPlanId: string,
  tenantId: string,
  spaceId: string,
) {
  const plan = await tx.projectPlan.findFirst({
    where: {
      id: projectPlanId,
      tenantId,
      space: spaceId,
      deletedAt: null,
    },
  });
  if (!plan) throw new NotFoundError("Projeto não encontrado");
  return plan;
}

function snapshotFromPlan(
  plan: PlanningDefinitionSnapshot,
): PlanningDefinitionSnapshot {
  return {
    problemStatement: plan.problemStatement,
    objective: plan.objective,
    description: plan.description,
    scopeIn: plan.scopeIn,
    scopeOut: plan.scopeOut,
    executionStrategy: plan.executionStrategy,
    complexity: plan.complexity,
    qaPlan: plan.qaPlan,
    criticalPathSummary: plan.criticalPathSummary,
    betaActive: plan.betaActive,
    betaDays: plan.betaDays,
    betaMonitoringFeeCents: plan.betaMonitoringFeeCents,
    warrantyDays: plan.warrantyDays,
    extendedWarrantyFeeCents: plan.extendedWarrantyFeeCents,
    initialEstimateMinutes: plan.initialEstimateMinutes,
  };
}

export type UpdatePlanningDefinitionInput =
  Partial<PlanningDefinitionSnapshot> & {
    projectConclusion?: string | null;
  };

/**
 * Atualiza campos de definição/planejamento. Mudança material incrementa
 * planningRevision e volta aprovação para DRAFT.
 */
export async function updatePlanningDefinition(
  projectPlanId: string,
  patch: UpdatePlanningDefinitionInput,
): Promise<{ planningRevision: number; bumped: boolean }> {
  const { tenantId, spaceId } = await scope();

  return prisma.$transaction(async (tx) => {
    await acquireProjectPlanLock(tx, tenantId, projectPlanId);
    const plan = await loadPlanOrThrow(tx, projectPlanId, tenantId, spaceId);
    const current = snapshotFromPlan(plan);
    const material = isMaterialPlanningChange(current, patch);

    const data: Prisma.ProjectPlanUpdateInput = {};
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) continue;
      (data as Record<string, unknown>)[k] = v;
    }
    if (Object.keys(data).length === 0) {
      throw new BadRequestError("Nada para alterar.");
    }

    await tx.projectPlan.update({
      where: { id: projectPlanId },
      data,
    });

    const bumped = material
      ? await bumpPlanningRevision(tx, tenantId, projectPlanId)
      : false;

    const fresh = await tx.projectPlan.findUniqueOrThrow({
      where: { id: projectPlanId },
      select: { planningRevision: true },
    });
    return { planningRevision: fresh.planningRevision, bumped };
  });
}

export async function listProjectRisks(
  projectPlanId: string,
): Promise<ProjectRiskDTO[]> {
  const { tenantId, spaceId } = await scope();
  const rows = await prisma.projectPlanRisk.findMany({
    where: {
      projectPlanId,
      tenantId,
      space: spaceId,
      deletedAt: null,
    },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
  });
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    probability: r.probability,
    impact: r.impact,
    mitigation: r.mitigation,
    contingencyPlan: r.contingencyPlan,
    position: r.position,
  }));
}

export async function createProjectRisk(
  projectPlanId: string,
  input: {
    title: string;
    probability: ProjectRiskDTO["probability"];
    impact: ProjectRiskDTO["impact"];
    mitigation?: string | null;
    contingencyPlan?: string | null;
  },
): Promise<ProjectRiskDTO> {
  const { tenantId, spaceId } = await scope();
  return prisma.$transaction(async (tx) => {
    await acquireProjectPlanLock(tx, tenantId, projectPlanId);
    await loadPlanOrThrow(tx, projectPlanId, tenantId, spaceId);
    const max = await tx.projectPlanRisk.aggregate({
      where: {
        projectPlanId,
        tenantId,
        space: spaceId,
        deletedAt: null,
      },
      _max: { position: true },
    });
    const row = await tx.projectPlanRisk.create({
      data: {
        tenantId,
        space: spaceId,
        projectPlanId,
        title: input.title.trim(),
        probability: input.probability,
        impact: input.impact,
        mitigation: input.mitigation?.trim() || null,
        contingencyPlan: input.contingencyPlan?.trim() || null,
        position: (max._max.position ?? -1) + 1,
      },
    });
    await bumpPlanningRevision(tx, tenantId, projectPlanId);
    return {
      id: row.id,
      title: row.title,
      probability: row.probability,
      impact: row.impact,
      mitigation: row.mitigation,
      contingencyPlan: row.contingencyPlan,
      position: row.position,
    };
  });
}

export async function updateProjectRisk(
  projectPlanId: string,
  riskId: string,
  input: Partial<{
    title: string;
    probability: ProjectRiskDTO["probability"];
    impact: ProjectRiskDTO["impact"];
    mitigation: string | null;
    contingencyPlan: string | null;
    position: number;
  }>,
): Promise<ProjectRiskDTO> {
  const { tenantId, spaceId } = await scope();
  return prisma.$transaction(async (tx) => {
    await acquireProjectPlanLock(tx, tenantId, projectPlanId);
    await loadPlanOrThrow(tx, projectPlanId, tenantId, spaceId);
    const existing = await tx.projectPlanRisk.findFirst({
      where: {
        id: riskId,
        projectPlanId,
        tenantId,
        space: spaceId,
        deletedAt: null,
      },
    });
    if (!existing) throw new NotFoundError("Risco não encontrado");
    const row = await tx.projectPlanRisk.update({
      where: { id: riskId },
      data: {
        ...(input.title !== undefined ? { title: input.title.trim() } : {}),
        ...(input.probability !== undefined
          ? { probability: input.probability }
          : {}),
        ...(input.impact !== undefined ? { impact: input.impact } : {}),
        ...(input.mitigation !== undefined
          ? { mitigation: input.mitigation?.trim() || null }
          : {}),
        ...(input.contingencyPlan !== undefined
          ? { contingencyPlan: input.contingencyPlan?.trim() || null }
          : {}),
        ...(input.position !== undefined ? { position: input.position } : {}),
      },
    });
    await bumpPlanningRevision(tx, tenantId, projectPlanId);
    return {
      id: row.id,
      title: row.title,
      probability: row.probability,
      impact: row.impact,
      mitigation: row.mitigation,
      contingencyPlan: row.contingencyPlan,
      position: row.position,
    };
  });
}

export async function deleteProjectRisk(
  projectPlanId: string,
  riskId: string,
): Promise<void> {
  const { tenantId, spaceId } = await scope();
  await prisma.$transaction(async (tx) => {
    await acquireProjectPlanLock(tx, tenantId, projectPlanId);
    await loadPlanOrThrow(tx, projectPlanId, tenantId, spaceId);
    const existing = await tx.projectPlanRisk.findFirst({
      where: {
        id: riskId,
        projectPlanId,
        tenantId,
        space: spaceId,
        deletedAt: null,
      },
    });
    if (!existing) throw new NotFoundError("Risco não encontrado");
    await tx.projectPlanRisk.update({
      where: { id: riskId },
      data: { deletedAt: new Date() },
    });
    await bumpPlanningRevision(tx, tenantId, projectPlanId);
  });
}

export async function createProjectDependency(
  projectPlanId: string,
  input: {
    type: ProjectDependencyDTO["type"];
    name: string;
    description?: string | null;
    critical?: boolean;
  },
): Promise<ProjectDependencyDTO> {
  const { tenantId, spaceId } = await scope();
  return prisma.$transaction(async (tx) => {
    await acquireProjectPlanLock(tx, tenantId, projectPlanId);
    await loadPlanOrThrow(tx, projectPlanId, tenantId, spaceId);
    const max = await tx.projectPlanDependency.aggregate({
      where: {
        projectPlanId,
        tenantId,
        space: spaceId,
        deletedAt: null,
      },
      _max: { position: true },
    });
    const row = await tx.projectPlanDependency.create({
      data: {
        tenantId,
        space: spaceId,
        projectPlanId,
        type: input.type,
        name: input.name.trim(),
        description: input.description?.trim() || null,
        critical: input.critical ?? false,
        position: (max._max.position ?? -1) + 1,
      },
    });
    await bumpPlanningRevision(tx, tenantId, projectPlanId);
    return {
      id: row.id,
      type: row.type,
      name: row.name,
      description: row.description,
      critical: row.critical,
      position: row.position,
    };
  });
}

export async function deleteProjectDependency(
  projectPlanId: string,
  dependencyId: string,
): Promise<void> {
  const { tenantId, spaceId } = await scope();
  await prisma.$transaction(async (tx) => {
    await acquireProjectPlanLock(tx, tenantId, projectPlanId);
    await loadPlanOrThrow(tx, projectPlanId, tenantId, spaceId);
    const existing = await tx.projectPlanDependency.findFirst({
      where: {
        id: dependencyId,
        projectPlanId,
        tenantId,
        space: spaceId,
        deletedAt: null,
      },
    });
    if (!existing) throw new NotFoundError("Dependência não encontrada");
    await tx.projectPlanDependency.update({
      where: { id: dependencyId },
      data: { deletedAt: new Date() },
    });
    await bumpPlanningRevision(tx, tenantId, projectPlanId);
  });
}

/** Monta o bloco lifecycle do detalhe (uma query batch, sem N+1). */
export async function loadProjectLifecycle(
  projectPlanId: string,
  tenantId: string,
  spaceId: string,
  plannedTaskMinutes: number,
): Promise<ProjectLifecycleDTO | null> {
  const plan = await prisma.projectPlan.findFirst({
    where: {
      id: projectPlanId,
      tenantId,
      space: spaceId,
      deletedAt: null,
    },
    select: {
      problemStatement: true,
      objective: true,
      complexity: true,
      description: true,
      scopeIn: true,
      scopeOut: true,
      executionStrategy: true,
      initialEstimateMinutes: true,
      qaPlan: true,
      criticalPathSummary: true,
      betaActive: true,
      betaDays: true,
      betaMonitoringFeeCents: true,
      betaEndsAt: true,
      warrantyDays: true,
      extendedWarrantyFeeCents: true,
      planningRevision: true,
      planningApprovalStatus: true,
      projectConclusion: true,
      clientId: true,
      client: { select: { email: true } },
      risks: {
        where: { deletedAt: null },
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
        select: {
          id: true,
          title: true,
          probability: true,
          impact: true,
          mitigation: true,
          contingencyPlan: true,
          position: true,
        },
      },
      dependencies: {
        where: { deletedAt: null },
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
        select: {
          id: true,
          type: true,
          name: true,
          description: true,
          critical: true,
          position: true,
        },
      },
    },
  });
  if (!plan) return null;

  const finance = await estimatePlanning(
    prisma,
    { tenantId, space: spaceId },
    plan,
    plannedTaskMinutes,
  );

  // Mesmo critério do gate PLANNING → DEVELOPMENT em
  // `completeProjectPlanStageInTx`: a tela não pode liberar o que ele recusa.
  const clientApproval = plan.clientId
    ? await prisma.projectPlanningApproval.findFirst({
        where: {
          projectPlanId,
          tenantId,
          space: spaceId,
          status: "APPROVED",
          revision: plan.planningRevision,
          internalRelease: false,
        },
        orderBy: { respondedAt: "desc" },
        select: { snapshot: true },
      })
    : null;

  const latest = await prisma.projectPlanningApproval.findFirst({
    where: { projectPlanId, tenantId, space: spaceId },
    orderBy: { requestedAt: "desc" },
    select: {
      revision: true,
      status: true,
      internalRelease: true,
      requestedAt: true,
      viewedAt: true,
      respondedAt: true,
    },
  });

  return {
    problemStatement: plan.problemStatement,
    objective: plan.objective,
    complexity: plan.complexity,
    description: plan.description,
    scopeIn: plan.scopeIn,
    scopeOut: plan.scopeOut,
    executionStrategy: plan.executionStrategy,
    initialEstimateMinutes: plan.initialEstimateMinutes,
    qaPlan: plan.qaPlan,
    criticalPathSummary: plan.criticalPathSummary,
    betaActive: plan.betaActive,
    betaDays: plan.betaDays,
    betaMonitoringFeeCents: plan.betaMonitoringFeeCents,
    betaEndsAt: plan.betaEndsAt ? plan.betaEndsAt.toISOString() : null,
    warrantyDays: plan.warrantyDays,
    extendedWarrantyFeeCents: plan.extendedWarrantyFeeCents,
    planningRevision: plan.planningRevision,
    planningApprovalStatus: plan.planningApprovalStatus,
    planningApprovedByClient: Boolean(
      clientApproval &&
        approvalSnapshotClientMatches(clientApproval.snapshot, plan.clientId),
    ),
    clientEmailValid: plan.clientId
      ? clientEmailIsValid(plan.client?.email)
      : null,
    planningApprovalLatest: latest
      ? {
          revision: latest.revision,
          status: latest.status,
          internalRelease: latest.internalRelease,
          requestedAt: latest.requestedAt.toISOString(),
          viewedAt: latest.viewedAt?.toISOString() ?? null,
          respondedAt: latest.respondedAt?.toISOString() ?? null,
        }
      : null,
    projectConclusion: plan.projectConclusion,
    risks: plan.risks,
    dependencies: plan.dependencies,
    plannedTaskMinutes: finance.plannedMinutes,
    finance,
  };
}

/**
 * Minutos estimados das Tasks PLANEJADAS (sem as de chamado) — mesmo recorte
 * do detalhe do projeto. Nunca tempo realizado.
 */
export async function plannedTaskMinutesFor(
  db: Prisma.TransactionClient | typeof prisma,
  scope: { tenantId: string; space: string; projectPlanId: string },
): Promise<number> {
  const agg = await db.task.aggregate({
    where: {
      projectPlanId: scope.projectPlanId,
      tenantId: scope.tenantId,
      space: scope.space,
      deletedAt: null,
      ticketId: null,
    },
    _sum: { estimatedMinutes: true },
  });
  return agg._sum.estimatedMinutes ?? 0;
}

/** Horas estimadas × Hora de Projeto + fees — ver `buildPlanningEstimate`. */
export async function estimatePlanning(
  db: Prisma.TransactionClient | typeof prisma,
  scope: { tenantId: string; space: string },
  plan: {
    betaActive: boolean;
    betaDays: number | null;
    betaMonitoringFeeCents: number | null;
    warrantyDays: number | null;
    extendedWarrantyFeeCents: number | null;
  },
  plannedMinutes: number,
): Promise<PlanningEstimate> {
  return buildPlanningEstimate({
    plannedMinutes,
    projectRate: await resolveProjectDefaultRate(db, scope),
    betaActive: plan.betaActive,
    betaDays: plan.betaDays,
    betaMonitoringFeeCents: plan.betaMonitoringFeeCents,
    warrantyDays: plan.warrantyDays,
    extendedWarrantyFeeCents: plan.extendedWarrantyFeeCents,
  });
}
