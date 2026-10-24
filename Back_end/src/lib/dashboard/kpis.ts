/**
 * Agregação do Dashboard (visão analítica — LeadForge OS).
 * KPIs e distribuições sobre Clientes e Tarefas/Projetos. Read-only.
 *
 * Espaços com `showProjects` (ex.: Ultratech) agregam a tabela Project;
 * os demais agregam Task.
 */

import { prisma } from "@backend/lib/prisma";
import type { ClientStatus, Prisma } from "@prisma/client";
import { CLIENT_STATUSES } from "@backend/lib/clientes/types";
import { getActiveSpace } from "@backend/lib/spaces/server";
import {
  TASK_STATUSES,
  type TaskStatus,
  type Priority,
} from "@backend/lib/tarefas/types";
import {
  PROJECT_FLOW_IDS,
  getFlowBoardStages,
  DONE_STAGE_IDS,
} from "@backend/lib/projetos/config";
import { DEAL_STAGE_LABELS, type DealStage } from "@backend/lib/crm/types";
import { endOfToday, type DashboardKpiRange } from "./dateRange";
import { todayDateOnlyUtc } from "@backend/lib/usuarios/classify-hours";
import { DEFAULT_TIMEZONE } from "@backend/lib/usuarios/schedule";
import { summarizeTaskStatuses } from "@backend/lib/relatorios/calc";

export type { DashboardRangePreset, DashboardKpiRange } from "./dateRange";
export { resolveDashboardRange } from "./dateRange";

const TENANT_ID = "leadforge";
const PRIORITIES_ORDER: Priority[] = ["URGENT", "HIGH", "MEDIUM", "LOW"];

export interface DashboardKpis {
  clients: {
    total: number;
    byStatus: Record<ClientStatus, number>;
  };
  tasks: {
    active: number;
    done: number;
    overdue: number;
    byStatus: Record<string, number>;
    byPriority: Record<Priority, number>;
  };
}

function zero<T extends string>(keys: T[]): Record<T, number> {
  return Object.fromEntries(keys.map((k) => [k, 0])) as Record<T, number>;
}

async function getTaskKpis(
  spaceId: string,
  inactive: TaskStatus[],
  doneStatuses: TaskStatus[],
  today: Date,
) {
  const taskBase: Prisma.TaskWhereInput = {
    tenantId: TENANT_ID,
    space: spaceId,
    deletedAt: null,
  };

  // done/active vêm de UM groupBy(status) via `summarizeTaskStatuses`
  // (lib/relatorios/calc.ts) — mesma fórmula do relatório de Tarefas, e sem a
  // query separada de `count(status in done)` que existia antes aqui (a
  // mesma informação já está em statusGroups).
  const [statusGroups, priorityGroups, overdueCount] = await Promise.all([
    prisma.task.groupBy({
      by: ["status"],
      where: taskBase,
      _count: { _all: true },
    }),
    prisma.task.groupBy({
      by: ["priority"],
      where: { ...taskBase, status: { notIn: inactive } },
      _count: { _all: true },
    }),
    // "Atrasada" = ativa E prazo ANTES de hoje (`today` já é meia-noite de
    // hoje — ver getDashboardKpis) — nunca conta tarefa de hoje como atrasada.
    prisma.task.count({
      where: {
        ...taskBase,
        status: { notIn: inactive },
        dueDate: { lt: today },
      },
    }),
  ]);

  const byStatus = zero(TASK_STATUSES);
  for (const g of statusGroups) byStatus[g.status] = g._count._all;

  const byPriority = zero(PRIORITIES_ORDER);
  for (const g of priorityGroups) byPriority[g.priority] = g._count._all;

  const total = statusGroups.reduce((sum, g) => sum + g._count._all, 0);
  const { done, inProgress: active } = summarizeTaskStatuses(
    statusGroups,
    doneStatuses,
    total,
  );

  return {
    active,
    done,
    overdue: overdueCount,
    byStatus,
    byPriority,
  };
}

async function getProjectKpis(spaceId: string, today: Date) {
  const base: Prisma.ProjectWhereInput = {
    tenantId: TENANT_ID,
    space: spaceId,
    deletedAt: null,
  };

  const [stageGroups, priorityGroups, doneCount, overdueCount] =
    await Promise.all([
      prisma.project.groupBy({
        by: ["stage"],
        where: base,
        _count: { _all: true },
      }),
      prisma.project.groupBy({
        by: ["priority"],
        where: { ...base, stage: { notIn: DONE_STAGE_IDS } },
        _count: { _all: true },
      }),
      prisma.project.count({
        where: { ...base, stage: { in: DONE_STAGE_IDS } },
      }),
      prisma.project.count({
        where: {
          ...base,
          stage: { notIn: DONE_STAGE_IDS },
          dueDate: { lt: today },
        },
      }),
    ]);

  const allStageIds = PROJECT_FLOW_IDS.flatMap((f) =>
    getFlowBoardStages(f).map((s) => s.id),
  );
  const uniqueIds = [...new Set(allStageIds)];
  const byStatus: Record<string, number> = zero(uniqueIds);
  for (const g of stageGroups) byStatus[g.stage] = g._count._all;

  const byPriority = zero(PRIORITIES_ORDER);
  for (const g of priorityGroups) byPriority[g.priority] = g._count._all;

  const active = stageGroups
    .filter((g) => !DONE_STAGE_IDS.includes(g.stage))
    .reduce((sum, g) => sum + g._count._all, 0);

  return {
    active,
    done: doneCount,
    overdue: overdueCount,
    byStatus,
    byPriority,
  };
}

export async function getDashboardKpis(): Promise<DashboardKpis> {
  const space = await getActiveSpace();

  // "Hoje" resolvido em America/Sao_Paulo (nunca a hora local do processo —
  // container roda em UTC em produção) e codificado como data pura em UTC,
  // igual `Task.dueDate`/`Project.dueDate` — fonte única do corte "atrasado",
  // igual à usada em lib/relatorios (tarefas/planejamentos).
  const today = todayDateOnlyUtc(DEFAULT_TIMEZONE);

  const clientBase: Prisma.ClientWhereInput = {
    tenantId: TENANT_ID,
    space: space.id,
    deletedAt: null,
  };

  const [clientTotal, clientGroups] = await Promise.all([
    prisma.client.count({ where: clientBase }),
    prisma.client.groupBy({
      by: ["status"],
      where: clientBase,
      _count: { _all: true },
    }),
  ]);

  const clientsByStatus = zero(CLIENT_STATUSES);
  for (const g of clientGroups) clientsByStatus[g.status] = g._count._all;

  const tasks = space.showProjects
    ? await getProjectKpis(space.id, today)
    : await getTaskKpis(
        space.id,
        space.board.inactiveStatuses,
        space.board.doneStatuses,
        today,
      );

  return {
    clients: { total: clientTotal, byStatus: clientsByStatus },
    tasks,
  };
}

// ---------------------------------------------------------------------------
// KPIs comerciais (volume/velocidade do funil) — seção nova no topo do
// Dashboard. Complementar a lib/comercial/kpis.ts (aba CRM > Visão geral,
// período mensal fixo, foco em meta/ticket médio): aqui o range é flexível
// (hoje/7d/30d/mês/customizado) e o foco é volume de leads + funil por
// contagem + comparação com o período anterior. Não duplica
// lib/dashboard/radar.ts ("Precisa da sua atenção"): aquele lista itens
// acionáveis um a um, este só soma números.
// ---------------------------------------------------------------------------

function dec(d: Prisma.Decimal | null): number {
  return d == null ? 0 : Number(d);
}

/** Etapas ativas do funil (fora de WON/LOST) — ordem de exibição do funil. */
const OPEN_STAGES: DealStage[] = [
  "NEW_LEAD",
  "CONTACTED",
  "DIAGNOSIS",
  "PROPOSAL_SENT",
  "NEGOTIATION",
];

export interface DashboardKpiFilters {
  range: DashboardKpiRange;
  assigneeId?: string;
  source?: string;
  pipelineId?: string;
}

/** Valor do período selecionado vs. o período anterior de mesma duração. */
export interface DashboardKpiComparison {
  current: number;
  previous: number;
}

export interface DashboardFunnelStage {
  stage: DealStage;
  label: string;
  count: number;
}

export interface DashboardOriginBreakdown {
  source: string;
  count: number;
}

export interface DashboardCommercialKpis {
  newLeads: DashboardKpiComparison;
  won: DashboardKpiComparison;
  lost: DashboardKpiComparison;
  revenueWon: DashboardKpiComparison;
  /** 0–1. */
  conversionRate: DashboardKpiComparison;
  /** `inProgress`/`opportunities`/`negotiations` são fotografia do funil de
   *  Deal AGORA — não filtrados pelo range (mede "quanto está parado em
   *  cada etapa", não "quanto entrou no período"). */
  inProgress: number; // CONTACTED + DIAGNOSIS
  opportunities: number; // total em aberto (todas as etapas não-terminais)
  negotiations: number; // NEGOTIATION
  /** Diferente dos três campos acima: vem de `Proposal`/`CommercialFlowEvent`
   *  (`type: "proposal.sent"`), não de `Deal.stage` — conta proposta pelo
   *  PRIMEIRO envio dentro do range, uma vez só, mesmo com reenvio
   *  administrativo depois. Ver `computeProposalsSentInRange`. O card
   *  "Proposta Enviada" do `funnel` abaixo continua sendo o estágio do Deal
   *  (fotografia agora), propositalmente diferente deste número. */
  proposalsSent: number;
  pendingFollowUps: number; // nextActionAt vencido/hoje, em etapa aberta
  /** Origem só dos leads NOVOS no range (senão fica dominado pelo que está
   *  simplesmente parado há mais tempo no funil). */
  byOrigin: DashboardOriginBreakdown[];
  funnel: DashboardFunnelStage[];
}

/**
 * "Propostas enviadas" no período — fonte é `CommercialFlowEvent`
 * (`type: "proposal.sent"`), não `Deal.stage`: o estágio do funil só diz
 * onde o negócio ESTÁ agora, não quando a proposta foi enviada (ver
 * auditoria "fonte confiável da data de envio de Proposal"). Cada proposta
 * conta uma única vez, pela data do seu PRIMEIRO envio — reenvio
 * administrativo (updateProposal genérico não passa por canTransition, ver
 * lib/propostas/status.ts) não pode fazer a mesma proposta contar de novo
 * num período posterior só porque o evento mais recente caiu ali.
 */
export async function computeProposalsSentInRange(params: {
  space: string;
  range: DashboardKpiRange;
  filters: DashboardKpiFilters;
  scopeFilter: Prisma.DealWhereInput;
}): Promise<number> {
  const { space, range, filters, scopeFilter } = params;

  // Primeiro envio de cada proposta, sem filtro de período ainda — o filtro
  // é sobre a data do PRIMEIRO evento, nunca sobre "algum evento no período".
  const firstSent = await prisma.commercialFlowEvent.groupBy({
    by: ["proposalId"],
    where: {
      tenantId: TENANT_ID,
      space,
      type: "proposal.sent",
      proposalId: { not: null },
    },
    _min: { createdAt: true },
  });

  const proposalIds = firstSent
    .filter((row) => {
      const first = row._min.createdAt;
      return first != null && first >= range.start && first < range.end;
    })
    .map((row) => row.proposalId)
    .filter((id): id is string => Boolean(id));

  if (proposalIds.length === 0) return 0;

  // Soft delete da proposta sempre respeitado. O dealId usado pro filtro de
  // CRM é o ATUAL (lido da Proposal agora), não o que estava no evento — o
  // vínculo com o CRM pode ter sido feito depois do primeiro envio.
  const proposals = await prisma.proposal.findMany({
    where: {
      id: { in: proposalIds },
      tenantId: TENANT_ID,
      space,
      deletedAt: null,
    },
    select: { id: true, dealId: true },
  });

  const hasCrmFilter = Boolean(
    filters.assigneeId || filters.source || filters.pipelineId,
  );
  if (!hasCrmFilter) return proposals.length;

  // Filtro de CRM ativo: só conta proposta cujo Deal atual bate no filtro —
  // sem deal vinculado, não há como atribuir a proposta ao vendedor/origem/
  // pipeline pedido, então ela não entra (não ignora o filtro em silêncio).
  const dealIds = proposals
    .map((p) => p.dealId)
    .filter((id): id is string => Boolean(id));
  const matchingDeals = dealIds.length
    ? await prisma.deal.findMany({
        where: { id: { in: dealIds }, ...scopeFilter },
        select: { id: true },
      })
    : [];
  const matchingDealIds = new Set(matchingDeals.map((d) => d.id));
  return proposals.filter((p) => p.dealId && matchingDealIds.has(p.dealId))
    .length;
}

export async function getCommercialDashboardKpis(
  filters: DashboardKpiFilters,
): Promise<DashboardCommercialKpis> {
  const space = await getActiveSpace();
  const { range } = filters;

  const scopeFilter: Prisma.DealWhereInput = {
    tenantId: TENANT_ID,
    space: space.id,
    deletedAt: null,
    ...(filters.assigneeId ? { assigneeId: filters.assigneeId } : {}),
    ...(filters.source ? { source: filters.source } : {}),
    ...(filters.pipelineId ? { pipelineId: filters.pipelineId } : {}),
  };

  const [
    newLeadsCurrent,
    newLeadsPrevious,
    wonCurrentAgg,
    wonPreviousAgg,
    lostCurrent,
    lostPrevious,
    openDeals,
    pendingFollowUps,
    originGroups,
    proposalsSentCount,
  ] = await Promise.all([
    prisma.deal.count({
      where: { ...scopeFilter, createdAt: { gte: range.start, lt: range.end } },
    }),
    prisma.deal.count({
      where: {
        ...scopeFilter,
        createdAt: { gte: range.previousStart, lt: range.previousEnd },
      },
    }),
    prisma.deal.aggregate({
      where: {
        ...scopeFilter,
        stage: "WON",
        wonAt: { gte: range.start, lt: range.end },
      },
      _sum: { estimatedValue: true },
      _count: { _all: true },
    }),
    prisma.deal.aggregate({
      where: {
        ...scopeFilter,
        stage: "WON",
        wonAt: { gte: range.previousStart, lt: range.previousEnd },
      },
      _sum: { estimatedValue: true },
      _count: { _all: true },
    }),
    prisma.deal.count({
      where: {
        ...scopeFilter,
        stage: "LOST",
        lostAt: { gte: range.start, lt: range.end },
      },
    }),
    prisma.deal.count({
      where: {
        ...scopeFilter,
        stage: "LOST",
        lostAt: { gte: range.previousStart, lt: range.previousEnd },
      },
    }),
    prisma.deal.findMany({
      where: { ...scopeFilter, stage: { in: OPEN_STAGES } },
      select: { stage: true },
    }),
    prisma.deal.count({
      where: {
        ...scopeFilter,
        stage: { in: OPEN_STAGES },
        nextActionAt: { lt: endOfToday() },
      },
    }),
    prisma.deal.groupBy({
      by: ["source"],
      where: { ...scopeFilter, createdAt: { gte: range.start, lt: range.end } },
      _count: { _all: true },
    }),
    computeProposalsSentInRange({
      space: space.id,
      range,
      filters,
      scopeFilter,
    }),
  ]);

  const funnelCounts = new Map<DealStage, number>();
  for (const d of openDeals) {
    funnelCounts.set(d.stage, (funnelCounts.get(d.stage) ?? 0) + 1);
  }
  const funnel: DashboardFunnelStage[] = OPEN_STAGES.map((stage) => ({
    stage,
    label: DEAL_STAGE_LABELS[stage],
    count: funnelCounts.get(stage) ?? 0,
  }));

  const wonCount = wonCurrentAgg._count._all;
  const wonCountPrevious = wonPreviousAgg._count._all;
  const conversionCurrent =
    wonCount + lostCurrent > 0 ? wonCount / (wonCount + lostCurrent) : 0;
  const conversionPrevious =
    wonCountPrevious + lostPrevious > 0
      ? wonCountPrevious / (wonCountPrevious + lostPrevious)
      : 0;

  const byOrigin: DashboardOriginBreakdown[] = originGroups
    .map((g) => ({ source: g.source || "Não informado", count: g._count._all }))
    .sort((a, b) => b.count - a.count);

  return {
    newLeads: { current: newLeadsCurrent, previous: newLeadsPrevious },
    won: { current: wonCount, previous: wonCountPrevious },
    lost: { current: lostCurrent, previous: lostPrevious },
    revenueWon: {
      current: dec(wonCurrentAgg._sum.estimatedValue),
      previous: dec(wonPreviousAgg._sum.estimatedValue),
    },
    conversionRate: {
      current: conversionCurrent,
      previous: conversionPrevious,
    },
    inProgress:
      (funnelCounts.get("CONTACTED") ?? 0) +
      (funnelCounts.get("DIAGNOSIS") ?? 0),
    opportunities: openDeals.length,
    negotiations: funnelCounts.get("NEGOTIATION") ?? 0,
    proposalsSent: proposalsSentCount,
    pendingFollowUps,
    byOrigin,
    funnel,
  };
}
