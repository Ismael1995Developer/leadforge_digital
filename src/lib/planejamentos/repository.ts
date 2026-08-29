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
import type { Prisma, ProjectPlan } from "@prisma/client";
import { NotFoundError, ConflictError } from "@/lib/api";
import { getCurrentTenantId } from "@/lib/tenant/context";
import { getActiveSpace } from "@/lib/spaces/server";
import { getSpace, type SpaceId } from "@/lib/spaces/config";
import { logInfo } from "@/lib/observability/logger";
import { summarizeTaskStatuses, planPendingCount } from "@/lib/relatorios/calc";
// Tipo apenas (sem valor em runtime) — `reunioes/types.ts` não importa nada
// deste módulo, então isso não fecha ciclo nenhum.
import type { ProjectPlanDTO } from "@/lib/reunioes/types";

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
