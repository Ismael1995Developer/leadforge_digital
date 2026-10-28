/**
 * Persistência das metas (GOALS.2 — `docs/metas.md`).
 *
 * Regras que valem para toda função daqui:
 * - Escopo EXPLÍCITO `{ tenantId, space }`, vindo do servidor
 *   (`requireGoalsAdmin`). Nenhum acesso por id isolado: id fora do escopo é
 *   "não encontrada", sem revelar se existe em outro lugar.
 * - Toda escrita é UMA transação que inclui a `GoalRevision` — a trilha
 *   autoritativa. Se a revisão falhar, nada muda. `recordActivity` vem depois,
 *   como efeito secundário (engole o próprio erro).
 * - Trava otimista: a escrita só vale com a `version` lida e `archivedAt`
 *   nulo (`updateMany` condicional); 0 linhas = 409. O índice único
 *   `(tenantId, space, year, metric)` é a autoridade contra duplicata — nada
 *   de `findFirst` + `create`.
 * - Sem DELETE: arquivar preenche `archivedAt`. Mês travado (fechado ou já
 *   terminado no fuso da empresa) nunca é redistribuído (`./plan.ts`).
 */

import { Prisma, type Goal, type GoalMonth } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from "@backend/lib/api-errors";
import { recordChange } from "@backend/lib/auditoria/repository";
import {
  getSpace,
  isSpaceId,
  type SpaceConfig,
} from "@backend/lib/spaces/config";
import { yearPosition } from "./calendar";
import {
  formatGoalValue,
  GOAL_METRIC_CATALOG,
  isGoalMetricAvailableIn,
  isGoalsAvailableIn,
} from "./catalog";
import {
  archivedRevisionChanges,
  buildInitialMonths,
  createdRevisionChanges,
  lockedMonths,
  redistributeOpenMonths,
  targetChangedRevisionChanges,
  type GoalRevisionChanges,
} from "./plan";
import type {
  GoalDTO,
  GoalMonthDTO,
  GoalRevisionDTO,
  GoalScope,
  GoalWithMonthsDTO,
} from "./types";
import type {
  GoalArchiveInput,
  GoalCreateInput,
  GoalUpdateInput,
} from "./validation";
import { getSpaceGoalYearConfig } from "./year-config";

export interface GoalReadContext {
  /** Fuso da empresa (`CompanyInfo.timezone`) — decide o mês travado. */
  timezone: string;
  now?: Date;
}

export interface GoalWriteContext extends GoalReadContext {
  actorId: string;
}

const NOT_FOUND = "Meta não encontrada.";
const STALE =
  "Esta meta foi alterada por outra pessoa — recarregue e tente de novo.";

type GoalWithMonths = Goal & { months: GoalMonth[] };

const withMonths = {
  months: { orderBy: { month: "asc" } },
} satisfies Prisma.GoalInclude;

function assertScope(scope: GoalScope): SpaceConfig {
  if (!scope.tenantId) throw new BadRequestError("Tenant ausente.");
  if (!isSpaceId(scope.space)) throw new BadRequestError("Espaço inválido.");
  const space = getSpace(scope.space);
  if (!isGoalsAvailableIn(space)) {
    throw new BadRequestError("Metas não estão disponíveis neste espaço.");
  }
  return space;
}

function isUniqueViolation(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002"
  );
}

const asJson = (changes: GoalRevisionChanges) =>
  changes as unknown as Prisma.InputJsonValue;

/**
 * Espelho em `UserActivityEvent`, DEPOIS do commit. Nunca derruba a operação:
 * a GoalRevision já gravou a auditoria. `recordActivity` engole a própria
 * falha; o `try` cobre até um erro antes dela (ex.: no diff), para a meta já
 * confirmada não virar 500 — e o usuário não repetir e tomar 409.
 */
async function mirrorActivity(
  input: Parameters<typeof recordChange>[0],
): Promise<void> {
  try {
    await recordChange(input);
  } catch {
    // Trilha secundária: a falha já foi registrada por recordActivity.
  }
}

function toGoalDTO(goal: Goal): GoalDTO {
  const definition = GOAL_METRIC_CATALOG[goal.metric];
  return {
    id: goal.id,
    year: goal.year,
    metric: goal.metric,
    label: definition.label,
    unit: definition.unit,
    annualTarget: goal.annualTarget,
    distribution: goal.distribution,
    version: goal.version,
    archivedAt: goal.archivedAt?.toISOString() ?? null,
    createdById: goal.createdById,
    createdAt: goal.createdAt.toISOString(),
    updatedAt: goal.updatedAt.toISOString(),
  };
}

function toGoalWithMonthsDTO(
  goal: GoalWithMonths,
  ctx: GoalReadContext,
): GoalWithMonthsDTO {
  const locked = new Set(
    lockedMonths(goal.year, goal.months, ctx.now ?? new Date(), ctx.timezone),
  );
  const months: GoalMonthDTO[] = goal.months.map((m) => ({
    month: m.month,
    weightBps: m.weightBps,
    target: m.target,
    requiredTarget: m.requiredTarget,
    realizedAtClose: m.realizedAtClose,
    closedAt: m.closedAt?.toISOString() ?? null,
    locked: locked.has(m.month),
  }));
  return { ...toGoalDTO(goal), months };
}

// ---------------------------------------------------------------------------
// Escrita
// ---------------------------------------------------------------------------

/** Goal + 12 GoalMonth + GoalRevision CREATED, tudo ou nada. */
export async function createGoal(
  scope: GoalScope,
  input: GoalCreateInput,
  ctx: GoalWriteContext,
): Promise<GoalWithMonthsDTO> {
  const space = assertScope(scope);
  if (!isGoalMetricAvailableIn(input.metric, space)) {
    throw new BadRequestError("Esta métrica não se aplica a este espaço.");
  }
  const now = ctx.now ?? new Date();
  if (yearPosition(now, input.year, ctx.timezone).state === "ENDED") {
    throw new BadRequestError(
      "Não é possível criar meta para um ano que já terminou.",
    );
  }
  const distribution = input.distribution ?? "UNIFORM";
  const yearConfig = await getSpaceGoalYearConfig(scope, input.year);
  const months = buildInitialMonths(
    input.annualTarget,
    distribution,
    yearConfig.activeFromMonth,
  );

  let goal: GoalWithMonths;
  try {
    goal = await prisma.$transaction(async (tx) => {
      const created = await tx.goal.create({
        data: {
          tenantId: scope.tenantId,
          space: scope.space,
          year: input.year,
          metric: input.metric,
          annualTarget: input.annualTarget,
          distribution,
          createdById: ctx.actorId,
          months: { create: months },
        },
        include: withMonths,
      });
      await tx.goalRevision.create({
        data: {
          tenantId: scope.tenantId,
          space: scope.space,
          goalId: created.id,
          changedById: ctx.actorId,
          kind: "CREATED",
          changes: asJson(createdRevisionChanges(created, months)),
          reason: input.reason ?? null,
        },
      });
      return created;
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new ConflictError(
        "Já existe meta desta métrica para este ano neste espaço (inclusive arquivada).",
      );
    }
    throw err;
  }

  await mirrorActivity({
    tenantId: scope.tenantId,
    userId: ctx.actorId,
    space: scope.space,
    type: "GOAL_CREATED",
    module: "configuracoes",
    entity: "Goal",
    entityId: goal.id,
    before: {},
    after: goal,
  });
  return toGoalWithMonthsDTO(goal, { ...ctx, now });
}

/**
 * Nova meta anual. Meses travados ficam com a meta original deles; só os
 * abertos são redistribuídos, com soma exata. Mesma meta anual = nada muda
 * (nem versão, nem revisão).
 */
export async function updateGoal(
  scope: GoalScope,
  id: string,
  input: GoalUpdateInput,
  ctx: GoalWriteContext,
): Promise<GoalWithMonthsDTO> {
  assertScope(scope);
  const now = ctx.now ?? new Date();

  const outcome = await prisma.$transaction(async (tx) => {
    const goal = await tx.goal.findFirst({
      where: { id, tenantId: scope.tenantId, space: scope.space },
      include: withMonths,
    });
    if (!goal) throw new NotFoundError(NOT_FOUND);
    if (goal.archivedAt) {
      throw new ConflictError("Meta arquivada não pode ser alterada.");
    }
    if (goal.version !== input.version) throw new ConflictError(STALE);
    if (goal.annualTarget === input.annualTarget) {
      return { before: goal, after: goal, changed: false };
    }

    const locked = lockedMonths(goal.year, goal.months, now, ctx.timezone);
    const plan = redistributeOpenMonths({
      newAnnualTarget: input.annualTarget,
      distribution: goal.distribution,
      months: goal.months,
      locked,
    });
    if (!plan.ok) {
      const unit = GOAL_METRIC_CATALOG[goal.metric].unit;
      throw new ConflictError(
        plan.reason === "BELOW_LOCKED_TOTAL"
          ? `A meta anual não pode ficar abaixo de ${formatGoalValue(unit, plan.lockedTotal)}, a soma das metas dos meses já fechados ou encerrados — esses meses não mudam.`
          : "Todos os meses já estão fechados ou encerrados: a meta anual não pode mais mudar.",
      );
    }

    const claimed = await tx.goal.updateMany({
      where: {
        id,
        tenantId: scope.tenantId,
        space: scope.space,
        version: input.version,
        archivedAt: null,
      },
      data: { annualTarget: input.annualTarget, version: { increment: 1 } },
    });
    if (claimed.count === 0) throw new ConflictError(STALE);

    for (const change of plan.changes) {
      const written = await tx.goalMonth.updateMany({
        where: { goalId: id, month: change.month, closedAt: null },
        data: { target: change.to },
      });
      if (written.count !== 1) {
        throw new ConflictError(
          "Um mês foi fechado durante a alteração — recarregue e tente de novo.",
        );
      }
    }

    await tx.goalRevision.create({
      data: {
        tenantId: scope.tenantId,
        space: scope.space,
        goalId: id,
        changedById: ctx.actorId,
        kind: "TARGET_CHANGED",
        changes: asJson(
          targetChangedRevisionChanges(
            goal.annualTarget,
            input.annualTarget,
            plan,
          ),
        ),
        reason: input.reason ?? null,
      },
    });
    const after = await tx.goal.findFirstOrThrow({
      where: { id, tenantId: scope.tenantId, space: scope.space },
      include: withMonths,
    });
    return { before: goal, after, changed: true };
  });

  if (outcome.changed) {
    await mirrorActivity({
      tenantId: scope.tenantId,
      userId: ctx.actorId,
      space: scope.space,
      type: "GOAL_UPDATED",
      module: "configuracoes",
      entity: "Goal",
      entityId: id,
      before: outcome.before,
      after: outcome.after,
    });
  }
  return toGoalWithMonthsDTO(outcome.after, { ...ctx, now });
}

/** `archivedAt = agora` + revisão ARCHIVED; meses e revisões ficam. */
export async function archiveGoal(
  scope: GoalScope,
  id: string,
  input: GoalArchiveInput,
  ctx: GoalWriteContext,
): Promise<GoalWithMonthsDTO> {
  assertScope(scope);
  const now = ctx.now ?? new Date();

  const outcome = await prisma.$transaction(async (tx) => {
    const goal = await tx.goal.findFirst({
      where: { id, tenantId: scope.tenantId, space: scope.space },
      include: withMonths,
    });
    if (!goal) throw new NotFoundError(NOT_FOUND);
    if (goal.archivedAt)
      throw new ConflictError("Esta meta já está arquivada.");
    if (goal.version !== input.version) throw new ConflictError(STALE);

    const claimed = await tx.goal.updateMany({
      where: {
        id,
        tenantId: scope.tenantId,
        space: scope.space,
        version: input.version,
        archivedAt: null,
      },
      data: { archivedAt: now, version: { increment: 1 } },
    });
    if (claimed.count === 0) throw new ConflictError(STALE);

    await tx.goalRevision.create({
      data: {
        tenantId: scope.tenantId,
        space: scope.space,
        goalId: id,
        changedById: ctx.actorId,
        kind: "ARCHIVED",
        changes: asJson(archivedRevisionChanges(now)),
        reason: input.reason ?? null,
      },
    });
    const after = await tx.goal.findFirstOrThrow({
      where: { id, tenantId: scope.tenantId, space: scope.space },
      include: withMonths,
    });
    return { before: goal, after };
  });

  await mirrorActivity({
    tenantId: scope.tenantId,
    userId: ctx.actorId,
    space: scope.space,
    type: "GOAL_ARCHIVED",
    module: "configuracoes",
    entity: "Goal",
    entityId: id,
    before: outcome.before,
    after: outcome.after,
  });
  return toGoalWithMonthsDTO(outcome.after, { ...ctx, now });
}

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------

export async function getGoal(
  scope: GoalScope,
  id: string,
): Promise<GoalDTO | null> {
  assertScope(scope);
  const goal = await prisma.goal.findFirst({
    where: { id, tenantId: scope.tenantId, space: scope.space },
  });
  return goal ? toGoalDTO(goal) : null;
}

export async function getGoalWithMonths(
  scope: GoalScope,
  id: string,
  ctx: GoalReadContext,
): Promise<GoalWithMonthsDTO | null> {
  assertScope(scope);
  const goal = await prisma.goal.findFirst({
    where: { id, tenantId: scope.tenantId, space: scope.space },
    include: withMonths,
  });
  return goal ? toGoalWithMonthsDTO(goal, ctx) : null;
}

/** Metas do espaço; arquivadas só com `includeArchived`. */
export async function listGoals(
  scope: GoalScope,
  filter: { year?: number; includeArchived?: boolean } = {},
): Promise<GoalDTO[]> {
  assertScope(scope);
  const goals = await prisma.goal.findMany({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      ...(filter.year !== undefined ? { year: filter.year } : {}),
      ...(filter.includeArchived ? {} : { archivedAt: null }),
    },
    orderBy: [{ year: "desc" }, { metric: "asc" }],
  });
  return goals.map(toGoalDTO);
}

/** Revisões em ordem cronológica; `null` se a meta não é do escopo. */
export async function listGoalRevisions(
  scope: GoalScope,
  goalId: string,
): Promise<GoalRevisionDTO[] | null> {
  if (!(await getGoal(scope, goalId))) return null;
  const rows = await prisma.goalRevision.findMany({
    where: { goalId, tenantId: scope.tenantId, space: scope.space },
    orderBy: [{ changedAt: "asc" }, { id: "asc" }],
  });
  // Uma consulta para todos os autores (soft-FK: usuário removido = sem nome).
  const authorIds = [
    ...new Set(
      rows.map((r) => r.changedById).filter((id): id is string => Boolean(id)),
    ),
  ];
  const authors = authorIds.length
    ? await prisma.user.findMany({
        where: { id: { in: authorIds } },
        select: { id: true, name: true },
      })
    : [];
  const nameById = new Map(authors.map((u) => [u.id, u.name]));
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    changes: r.changes as unknown as GoalRevisionChanges,
    reason: r.reason,
    changedById: r.changedById,
    changedByName: r.changedById ? (nameById.get(r.changedById) ?? null) : null,
    changedAt: r.changedAt.toISOString(),
  }));
}

/**
 * Metas ATIVAS de um ano, com os meses, numa consulta só — para o lote do
 * Dashboard. Arquivada nunca entra; o escopo é o do servidor.
 */
export async function listActiveGoalsWithMonths(
  scope: GoalScope,
  year: number,
  ctx: GoalReadContext,
): Promise<GoalWithMonthsDTO[]> {
  assertScope(scope);
  const goals = await prisma.goal.findMany({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      year,
      archivedAt: null,
    },
    include: withMonths,
    orderBy: { metric: "asc" },
  });
  return goals.map((goal) => toGoalWithMonthsDTO(goal, ctx));
}
