/**
 * Configuração do ano operacional de metas por espaço
 * (`SpaceGoalYearConfig.activeFromMonth`). Default ausente = 1.
 *
 * PUT redistribui todas as metas ATIVAS do espaço/ano e grava revisão
 * `ACTIVE_FROM_CHANGED` em cada uma.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { BadRequestError, ConflictError } from "@backend/lib/api-errors";
import { isSpaceId, getSpace } from "@backend/lib/spaces/config";
import { planActiveFromRedistribution } from "./active-from";
import {
  formatGoalValue,
  GOAL_METRIC_CATALOG,
  isGoalsAvailableIn,
} from "./catalog";
import {
  activeFromChangedRevisionChanges,
  lockedMonths,
  type GoalRevisionChanges,
} from "./plan";
import type { GoalScope } from "./types";
import type { GoalYearConfigInput } from "./validation";

export interface SpaceGoalYearConfigDTO {
  year: number;
  activeFromMonth: number;
  /** true quando a linha existe na tabela (não é o default implícito). */
  persisted: boolean;
}

export interface GoalWriteContext {
  actorId: string;
  timezone: string;
  now?: Date;
}

const asJson = (changes: GoalRevisionChanges) =>
  changes as unknown as Prisma.InputJsonValue;

function assertScope(scope: GoalScope) {
  if (!scope.tenantId) throw new BadRequestError("Tenant ausente.");
  if (!isSpaceId(scope.space)) throw new BadRequestError("Espaço inválido.");
  const space = getSpace(scope.space);
  if (!isGoalsAvailableIn(space)) {
    throw new BadRequestError("Metas não estão disponíveis neste espaço.");
  }
}

/** Lê a config do ano; sem linha → activeFromMonth = 1. */
export async function getSpaceGoalYearConfig(
  scope: GoalScope,
  year: number,
): Promise<SpaceGoalYearConfigDTO> {
  assertScope(scope);
  const row = await prisma.spaceGoalYearConfig.findUnique({
    where: {
      tenantId_space_year: {
        tenantId: scope.tenantId,
        space: scope.space,
        year,
      },
    },
  });
  return {
    year,
    activeFromMonth: row?.activeFromMonth ?? 1,
    persisted: Boolean(row),
  };
}

/**
 * Upsert da config + redistribuição das metas ativas do ano.
 * Meses inativos já fechados: zera requiredTarget/realizedAtClose (mantém closedAt).
 */
export async function upsertSpaceGoalYearConfig(
  scope: GoalScope,
  input: GoalYearConfigInput,
  ctx: GoalWriteContext,
): Promise<{
  config: SpaceGoalYearConfigDTO;
  goalsUpdated: number;
}> {
  assertScope(scope);
  const now = ctx.now ?? new Date();
  const previous = await getSpaceGoalYearConfig(scope, input.year);
  if (
    previous.persisted &&
    previous.activeFromMonth === input.activeFromMonth
  ) {
    return { config: previous, goalsUpdated: 0 };
  }
  // Mesmo default implícito (1) sem linha: gravar 1 ainda cria a linha e
  // redistribui se as metas não estiverem alinhadas — só no-op se já era 1
  // persistido ou implícito E não há o que redistribuir? Plano: ao gravar,
  // sempre aplica redistribuição. Se de 1 implícito para 1 explícito, ainda
  // redistribui (idempotente se já uniforme jan–dez).
  if (!previous.persisted && input.activeFromMonth === 1) {
    // Só materializa a linha sem mexer em metas já no padrão clássico.
    await prisma.spaceGoalYearConfig.upsert({
      where: {
        tenantId_space_year: {
          tenantId: scope.tenantId,
          space: scope.space,
          year: input.year,
        },
      },
      create: {
        tenantId: scope.tenantId,
        space: scope.space,
        year: input.year,
        activeFromMonth: 1,
      },
      update: { activeFromMonth: 1 },
    });
    return {
      config: { year: input.year, activeFromMonth: 1, persisted: true },
      goalsUpdated: 0,
    };
  }

  const result = await prisma.$transaction(async (tx) => {
    const config = await tx.spaceGoalYearConfig.upsert({
      where: {
        tenantId_space_year: {
          tenantId: scope.tenantId,
          space: scope.space,
          year: input.year,
        },
      },
      create: {
        tenantId: scope.tenantId,
        space: scope.space,
        year: input.year,
        activeFromMonth: input.activeFromMonth,
      },
      update: { activeFromMonth: input.activeFromMonth },
    });

    const goals = await tx.goal.findMany({
      where: {
        tenantId: scope.tenantId,
        space: scope.space,
        year: input.year,
        archivedAt: null,
      },
      include: { months: { orderBy: { month: "asc" } } },
    });

    let goalsUpdated = 0;
    for (const goal of goals) {
      const locked = lockedMonths(
        goal.year,
        goal.months,
        now,
        ctx.timezone,
      ).filter((m) => m >= input.activeFromMonth);

      const plan = planActiveFromRedistribution({
        annualTarget: goal.annualTarget,
        distribution: goal.distribution,
        months: goal.months,
        activeFromMonth: input.activeFromMonth,
        lockedActive: locked,
      });
      if (!plan.ok) {
        const unit = GOAL_METRIC_CATALOG[goal.metric].unit;
        throw new ConflictError(
          plan.reason === "BELOW_LOCKED_TOTAL"
            ? `Não dá para iniciar em mês ${input.activeFromMonth}: a soma das metas dos meses ativos já encerrados (${formatGoalValue(unit, plan.lockedTotal)}) supera a anual.`
            : `Não há meses abertos para redistribuir a meta após o início em ${input.activeFromMonth}.`,
        );
      }

      const needsWrite =
        plan.changes.length > 0 ||
        goal.months.some((m, i) => m.weightBps !== plan.weightBps[i]);
      if (!needsWrite) continue;

      for (let i = 0; i < 12; i++) {
        const month = i + 1;
        const inactive = month < input.activeFromMonth;
        const data: Prisma.GoalMonthUpdateManyMutationInput = {
          target: plan.targets[i],
          weightBps: plan.weightBps[i],
        };
        if (inactive) {
          // Correção consciente: snapshot “não cumprido” de mês fora da
          // operação não deve poluir o acumulado.
          data.requiredTarget = 0;
          data.realizedAtClose = 0;
        }
        await tx.goalMonth.updateMany({
          where: { goalId: goal.id, month },
          data,
        });
      }

      await tx.goal.update({
        where: { id: goal.id },
        data: { version: { increment: 1 } },
      });

      await tx.goalRevision.create({
        data: {
          tenantId: scope.tenantId,
          space: scope.space,
          goalId: goal.id,
          changedById: ctx.actorId,
          kind: "ACTIVE_FROM_CHANGED",
          changes: asJson(
            activeFromChangedRevisionChanges({
              from: previous.activeFromMonth,
              to: input.activeFromMonth,
              changes: plan.changes,
              lockedMonths: plan.lockedMonths,
              inactiveMonths: plan.inactiveMonths,
            }),
          ),
          reason: input.reason ?? null,
        },
      });
      goalsUpdated += 1;
    }

    return { config, goalsUpdated };
  });

  return {
    config: {
      year: result.config.year,
      activeFromMonth: result.config.activeFromMonth,
      persisted: true,
    },
    goalsUpdated: result.goalsUpdated,
  };
}
