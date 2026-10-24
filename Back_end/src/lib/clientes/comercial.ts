/**
 * Ficha Comercial do Client (PR13) — composição de leitura sobre entidades
 * já existentes (Deal, Proposal, Contract, Invoice, Task, Meeting), sem
 * criar nenhuma entidade nova nem alterar lifecycle de nenhuma delas. Toda
 * a lógica nova do PR13 vive AQUI (nunca em `clientes/repository.ts`,
 * `tarefas/repository.ts` ou `reunioes/repository.ts` — auditoria §5/§20).
 *
 * Regra de ouro (auditoria §4/§6): toda função abaixo abre resolvendo o
 * Client como ÂNCORA (`resolveClientAnchor`) — id + tenantId (sempre
 * `getCurrentTenantId()`, NUNCA o `TENANT_ID = "leadforge"` hardcoded do
 * resto do módulo de Clientes) + space ativo + `deletedAt: null`. Só depois
 * disso o `client.id` já validado alimenta as demais queries. Cliente
 * inexistente, de outro tenant, de outro space, soft-deletado, ou espaço
 * sem `showCrm` — todos os casos caem no MESMO 404 (nunca distinguir,
 * auditoria §29).
 */

import { prisma } from "@backend/lib/prisma";
import type { Prisma, ClientStatus } from "@prisma/client";
import { NotFoundError } from "@backend/lib/api";
import { getActiveSpace } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import type { SpaceConfig, SpaceId } from "@backend/lib/spaces/config";
import { startOfDay } from "@backend/lib/shared/dates";
import {
  deriveCanonicalProposal,
  type CanonicalProposalCandidate,
} from "@backend/lib/propostas/proposal-selection";
import type {
  ClientCurrentDealKind,
  ClientDealSummaryDTO,
  ClientContractSummaryDTO,
  ClientInvoiceSummaryDTO,
  ClientMeetingSummaryDTO,
  ClientOverviewDTO,
  ClientProposalSummaryDTO,
  ClientTaskSummaryDTO,
  PaginatedResult,
} from "./comercial.types";

const PAGE_SIZE = 20;
/** Correção pós-#296, item 10: `page` nunca pode crescer sem limite (offset
 *  pagination — uma página absurda ainda força o Postgres a varrer/pular
 *  todas as anteriores). `pageSize` nunca é aceito do browser (sempre
 *  `PAGE_SIZE` fixo acima). */
const MAX_PAGE = 1000;

// Mensagem ÚNICA pra todo motivo de falha da âncora (correção pós-#296, item
// 12) — Cliente inexistente, de outro tenant, de outro space, soft-deletado
// ou espaço sem `showCrm` são, do ponto de vista de quem chama, a MESMA
// coisa: "esta ficha comercial não existe pra você". Nunca dar pistas de
// qual dos motivos é o verdadeiro (auditoria §29).
const ANCHOR_NOT_FOUND_MESSAGE = "Cliente não encontrado.";

const DEAL_SUMMARY_SELECT = {
  id: true,
  title: true,
  stage: true,
  temperature: true,
  estimatedValue: true,
  createdAt: true,
  updatedAt: true,
  wonAt: true,
  lostAt: true,
  pipeline: { select: { name: true } },
  pipelineStage: { select: { name: true, color: true } },
  assignee: { select: { name: true } },
} satisfies Prisma.DealSelect;

type DealSummaryRow = Prisma.DealGetPayload<{
  select: typeof DEAL_SUMMARY_SELECT;
}>;

// Correção pós-#296, item 9: SELECT explícito — nunca `signedIp`/
// `signedUserAgent`/`signedByDocument`/`signedByName`/`content`/
// `shareToken`/etc. PII técnica não é só "não serializada" no DTO: quando
// não é necessária, nem é buscada do banco.
const CONTRACT_SUMMARY_SELECT = {
  id: true,
  status: true,
  proposalId: true,
  createdAt: true,
  signedAt: true,
  totalValue: true,
  duration: true,
} satisfies Prisma.ContractSelect;

type ContractSummaryRow = Prisma.ContractGetPayload<{
  select: typeof CONTRACT_SUMMARY_SELECT;
}>;

const TASK_SUMMARY_SELECT = {
  id: true,
  title: true,
  status: true,
  priority: true,
  type: true,
  workContext: true,
  dueDate: true,
} satisfies Prisma.TaskSelect;

type TaskSummaryRow = Prisma.TaskGetPayload<{
  select: typeof TASK_SUMMARY_SELECT;
}>;

const MEETING_SUMMARY_SELECT = {
  id: true,
  title: true,
  status: true,
  startedAt: true,
  endedAt: true,
  dealId: true,
} satisfies Prisma.MeetingSelect;

type MeetingSummaryRow = Prisma.MeetingGetPayload<{
  select: typeof MEETING_SUMMARY_SELECT;
}>;

interface ClientAnchor {
  client: {
    id: string;
    status: ClientStatus;
    billingBlocked: boolean;
    billingBlockedAt: Date | null;
  };
  tenantId: string;
  space: SpaceConfig;
}

/** Resolve e valida o Client (auditoria §4/§6/§7) — único ponto de entrada
 *  de todas as funções deste módulo. Nunca chamar `getClient(id)` legado
 *  aqui (debt do `TENANT_ID` hardcoded, auditoria §5/§28). */
async function resolveClientAnchor(id: string): Promise<ClientAnchor> {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpace();
  if (!space.showCrm) {
    throw new NotFoundError(ANCHOR_NOT_FOUND_MESSAGE);
  }
  const client = await prisma.client.findFirst({
    where: { id, tenantId, space: space.id, deletedAt: null },
    select: {
      id: true,
      status: true,
      billingBlocked: true,
      billingBlockedAt: true,
    },
  });
  if (!client) throw new NotFoundError(ANCHOR_NOT_FOUND_MESSAGE);
  return { client, tenantId, space };
}

function clampPage(page: number): number {
  if (!Number.isFinite(page) || page < 1) return 1;
  return Math.min(Math.floor(page), MAX_PAGE);
}

function toDealSummary(
  d: DealSummaryRow,
  commercialValue: number | null,
): ClientDealSummaryDTO {
  return {
    id: d.id,
    title: d.title,
    stage: d.stage,
    temperature: d.temperature,
    pipelineName: d.pipeline?.name ?? null,
    stageName: d.pipelineStage?.name ?? null,
    stageColor: d.pipelineStage?.color ?? null,
    assigneeName: d.assignee?.name ?? null,
    estimatedValue: d.estimatedValue !== null ? Number(d.estimatedValue) : null,
    commercialValue,
    createdAt: d.createdAt.toISOString(),
    updatedAt: d.updatedAt.toISOString(),
    wonAt: d.wonAt ? d.wonAt.toISOString() : null,
    lostAt: d.lostAt ? d.lostAt.toISOString() : null,
  };
}

function toProposalSummary(
  p: CanonicalProposalCandidate & {
    dealId: string | null;
    total: Prisma.Decimal;
    validUntil: Date | null;
    createdAt: Date;
    updatedAt: Date;
  },
): ClientProposalSummaryDTO {
  return {
    id: p.id,
    dealId: p.dealId,
    status: p.status,
    isCurrent: p.isCurrent,
    total: Number(p.total),
    validUntil: p.validUntil ? p.validUntil.toISOString() : null,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

function toContractSummary(c: ContractSummaryRow): ClientContractSummaryDTO {
  return {
    id: c.id,
    status: c.status,
    proposalId: c.proposalId,
    createdAt: c.createdAt.toISOString(),
    signedAt: c.signedAt ? c.signedAt.toISOString() : null,
    totalValue: Number(c.totalValue),
    duration: c.duration,
  };
}

function toTaskSummary(t: TaskSummaryRow): ClientTaskSummaryDTO {
  return {
    id: t.id,
    title: t.title,
    status: t.status,
    priority: t.priority,
    type: t.type,
    workContext: t.workContext,
    dueDate: t.dueDate ? t.dueDate.toISOString() : null,
  };
}

/** Nunca uma query de Deal por Meeting — mesmo princípio de
 *  `batchDealTitles` em `reunioes/repository.ts` (não reaproveitado
 *  diretamente porque não é exportado, e a auditoria §17 pede pra não
 *  alterar aquele módulo neste PR).
 *
 * Correção pós-#296, item 8 (defesa em profundidade): filtra também por
 * `clientId` do Client-âncora e `deletedAt: null` — um `Meeting.dealId`
 * inconsistente (apontando pra um Deal de OUTRO Client, ou já
 * soft-deletado) nunca resolve título nenhum, mesmo que o id "bata" por
 * coincidência/dado corrompido. Não é uma mudança de PR10 (Meeting em si
 * nunca decide por `dealId` sozinho, isso já era assim) — é só este módulo
 * de leitura nunca confiando cegamente no soft-FK. */
async function batchDealTitles(
  dealIds: string[],
  tenantId: string,
  spaceId: SpaceId,
  clientId: string,
): Promise<Map<string, string>> {
  if (dealIds.length === 0) return new Map();
  const deals = await prisma.deal.findMany({
    where: {
      id: { in: dealIds },
      tenantId,
      space: spaceId,
      clientId,
      deletedAt: null,
    },
    select: { id: true, title: true },
  });
  return new Map(deals.map((d) => [d.id, d.title]));
}

function toMeetingSummary(
  m: MeetingSummaryRow,
  dealTitles: Map<string, string>,
): ClientMeetingSummaryDTO {
  return {
    id: m.id,
    title: m.title,
    status: m.status,
    startedAt: m.startedAt.toISOString(),
    endedAt: m.endedAt ? m.endedAt.toISOString() : null,
    dealId: m.dealId,
    dealTitle: m.dealId ? (dealTitles.get(m.dealId) ?? null) : null,
  };
}

/** Mesmo princípio de `attachCommercialValues` (`crm/repository.ts`, não
 *  exportado) — batch único (`dealId: {in: ids}`), nunca uma query de
 *  Proposal por Deal. Reusa o helper PÚBLICO (`deriveCanonicalProposal`),
 *  nunca reimplementa a regra de seleção (auditoria §11/§12).
 *
 * Correção pós-#296, item 7 (defesa em profundidade): também filtra por
 * `clientId` do Client-âncora — um dado inconsistente onde
 * `Proposal.dealId` aponta pro Deal certo mas `Proposal.clientId` é de
 * OUTRO Client nunca entra no cálculo desta ficha. */
async function batchCanonicalProposalTotals(
  dealIds: string[],
  tenantId: string,
  spaceId: SpaceId,
  clientId: string,
): Promise<Map<string, number | null>> {
  if (dealIds.length === 0) return new Map();
  const proposals = await prisma.proposal.findMany({
    where: {
      dealId: { in: dealIds },
      tenantId,
      space: spaceId,
      clientId,
      deletedAt: null,
    },
    select: {
      id: true,
      dealId: true,
      status: true,
      isCurrent: true,
      total: true,
    },
  });
  const byDeal = new Map<string, typeof proposals>();
  for (const p of proposals) {
    if (!p.dealId) continue;
    const list = byDeal.get(p.dealId) ?? [];
    list.push(p);
    byDeal.set(p.dealId, list);
  }
  const result = new Map<string, number | null>();
  for (const id of dealIds) {
    const group = byDeal.get(id);
    const canonical = group ? deriveCanonicalProposal(group).proposal : null;
    result.set(id, canonical ? Number(canonical.total) : null);
  }
  return result;
}

/**
 * Negócio atual do Client (auditoria §7/§10) — NUNCA carrega todos os
 * Deals pra escolher: 3 queries `take=1` (uma por balde), em paralelo.
 * Prioridade: aberto (`stage NOT IN [WON,LOST]`) > WON mais recente > LOST
 * mais recente (histórico) > nenhum. `stage` só decide o balde — nome
 * exibido vem de `pipelineStage.name`/`color`, nunca da enum.
 *
 * Correção pós-#296, item 5: a migration que introduziu `wonAt`/`lostAt`
 * não fez backfill dos Deals antigos — um `WON`/`LOST` legado com o campo
 * `null` não pode "vencer" por `ORDER BY ... DESC` (Postgres põe NULL
 * primeiro nessa ordem) contra um Deal datado corretamente depois dele.
 * `nulls: "last"` + fallback determinístico por `updatedAt`/`id` garante
 * que o mais recente de verdade sempre vence, e que o resultado nunca
 * depende de uma ordem "por acaso" do Postgres entre duas linhas legadas
 * empatadas.
 */
async function pickCurrentDeal(
  clientId: string,
  tenantId: string,
  spaceId: SpaceId,
): Promise<{
  deal: DealSummaryRow | null;
  kind: ClientCurrentDealKind | null;
}> {
  const base = { clientId, tenantId, space: spaceId, deletedAt: null } as const;
  const [open, won, lost] = await Promise.all([
    prisma.deal.findFirst({
      where: { ...base, stage: { notIn: ["WON", "LOST"] } },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      select: DEAL_SUMMARY_SELECT,
    }),
    prisma.deal.findFirst({
      where: { ...base, stage: "WON" },
      orderBy: [
        { wonAt: { sort: "desc", nulls: "last" } },
        { updatedAt: "desc" },
        { id: "desc" },
      ],
      select: DEAL_SUMMARY_SELECT,
    }),
    prisma.deal.findFirst({
      where: { ...base, stage: "LOST" },
      orderBy: [
        { lostAt: { sort: "desc", nulls: "last" } },
        { updatedAt: "desc" },
        { id: "desc" },
      ],
      select: DEAL_SUMMARY_SELECT,
    }),
  ]);
  if (open) return { deal: open, kind: "OPEN" };
  if (won) return { deal: won, kind: "WON" };
  if (lost) return { deal: lost, kind: "LOST" };
  return { deal: null, kind: null };
}

/** Contrato atual do Client (auditoria §9/§13) — prioridade SIGNED > SENT >
 *  DRAFT, 3 queries `take=1` em paralelo. Cancelados nunca aparecem aqui
 *  (só no histórico/lista, `listClientContracts`).
 *
 * Correção pós-#296, item 6: mesma robustez do Deal WON/LOST (item 5) —
 * `signedAt` nulls last + fallback determinístico por `createdAt`/`id`,
 * pra um Contrato SIGNED legado sem `signedAt` preenchido nunca "vencer"
 * um mais recente só por ordem incidental do Postgres. */
async function pickCurrentContract(
  clientId: string,
  tenantId: string,
  spaceId: SpaceId,
): Promise<ContractSummaryRow | null> {
  const base = { clientId, tenantId, space: spaceId, deletedAt: null } as const;
  const [signed, sent, draft] = await Promise.all([
    prisma.contract.findFirst({
      where: { ...base, status: "SIGNED" },
      orderBy: [
        { signedAt: { sort: "desc", nulls: "last" } },
        { createdAt: "desc" },
        { id: "desc" },
      ],
      select: CONTRACT_SUMMARY_SELECT,
    }),
    prisma.contract.findFirst({
      where: { ...base, status: "SENT" },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: CONTRACT_SUMMARY_SELECT,
    }),
    prisma.contract.findFirst({
      where: { ...base, status: "DRAFT" },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: CONTRACT_SUMMARY_SELECT,
    }),
  ]);
  return signed ?? sent ?? draft ?? null;
}

/** Financeiro (auditoria §10/§14) — Invoice é autoridade, só RECEIVABLE,
 *  "vencido" sempre derivado no servidor (`PENDING + dueDate < hoje`,
 *  nunca um status "OVERDUE" — não existe). Payment nunca entra aqui.
 *
 * Correção pós-#296, item 4: "próxima cobrança" é a próxima a VENCER
 * (`dueDate >= hoje`), nunca a PENDING mais antiga (que podia ser uma já
 * vencida) — faturas vencidas continuam contabilizadas em `emAberto`/
 * `vencido`, só não aparecem como "próxima". Sem nenhuma PENDING futura,
 * `proximaCobranca` é `null` (mesmo havendo vencidas). */
async function getClientBillingSummary(
  clientId: string,
  tenantId: string,
  spaceId: SpaceId,
): Promise<ClientOverviewDTO["financeiro"]> {
  const today = startOfDay();
  const base = {
    clientId,
    tenantId,
    space: spaceId,
    type: "RECEIVABLE",
    deletedAt: null,
  } as const;
  const [aberto, vencido, pago, proxima] = await Promise.all([
    prisma.invoice.aggregate({
      _sum: { amount: true },
      where: { ...base, status: "PENDING" },
    }),
    prisma.invoice.aggregate({
      _sum: { amount: true },
      where: { ...base, status: "PENDING", dueDate: { lt: today } },
    }),
    prisma.invoice.aggregate({
      _sum: { amount: true },
      where: { ...base, status: "PAID" },
    }),
    prisma.invoice.findFirst({
      where: { ...base, status: "PENDING", dueDate: { gte: today } },
      orderBy: { dueDate: "asc" },
      select: { id: true, amount: true, dueDate: true },
    }),
  ]);
  return {
    emAberto: Number(aberto._sum.amount ?? 0),
    vencido: Number(vencido._sum.amount ?? 0),
    pagoAcumulado: Number(pago._sum.amount ?? 0),
    proximaCobranca: proxima
      ? {
          id: proxima.id,
          amount: Number(proxima.amount),
          dueDate: proxima.dueDate.toISOString(),
        }
      : null,
  };
}

/** Operacional — Tasks (auditoria §11/§15). "Abertas" = fora dos
 *  `inactiveStatuses` do Space (correção pós-#296, item 1 — NUNCA só
 *  `doneStatuses`: em marketing, `doneStatuses` só tem `DONE`, mas
 *  `inactiveStatuses` também inclui `CANCELLED`; sem essa correção uma
 *  Task cancelada contava como "aberta" e podia até virar "próxima
 *  Task"). Mesma definição usada pra "próxima Task". */
async function getClientTaskSummary(
  clientId: string,
  tenantId: string,
  space: SpaceConfig,
): Promise<{ tasksAbertas: number; proximaTask: ClientTaskSummaryDTO | null }> {
  const base = {
    clientId,
    tenantId,
    space: space.id,
    deletedAt: null,
    status: { notIn: space.board.inactiveStatuses },
  } as const;
  const [tasksAbertas, proximaTaskRow] = await Promise.all([
    prisma.task.count({ where: base }),
    prisma.task.findFirst({
      where: { ...base, dueDate: { not: null } },
      orderBy: { dueDate: "asc" },
      select: TASK_SUMMARY_SELECT,
    }),
  ]);
  return {
    tasksAbertas,
    proximaTask: proximaTaskRow ? toTaskSummary(proximaTaskRow) : null,
  };
}

/** Operacional — Meeting (auditoria §12/§15). Meeting NÃO é agenda: se
 *  houver uma em andamento, mostra ela; senão, a última encerrada. Nunca
 *  "próxima reunião agendada" (isso é Task, não Meeting). */
async function getClientMeetingSummary(
  clientId: string,
  tenantId: string,
  spaceId: SpaceId,
): Promise<ClientOverviewDTO["operacional"]["meeting"]> {
  const base = { clientId, tenantId, space: spaceId, deletedAt: null } as const;
  const inProgress = await prisma.meeting.findFirst({
    where: { ...base, status: "IN_PROGRESS" },
    orderBy: { startedAt: "desc" },
    select: MEETING_SUMMARY_SELECT,
  });
  const chosen = inProgress
    ? { row: inProgress, kind: "IN_PROGRESS" as const }
    : await prisma.meeting
        .findFirst({
          where: { ...base, status: "ENDED" },
          orderBy: { endedAt: "desc" },
          select: MEETING_SUMMARY_SELECT,
        })
        .then((ended) =>
          ended ? { row: ended, kind: "ENDED" as const } : null,
        );
  if (!chosen) return null;
  const dealTitles = chosen.row.dealId
    ? await batchDealTitles([chosen.row.dealId], tenantId, spaceId, clientId)
    : new Map<string, string>();
  return {
    kind: chosen.kind,
    meeting: toMeetingSummary(chosen.row, dealTitles),
  };
}

/**
 * Overview da ficha comercial (auditoria §6/§17) — 1 âncora + queries
 * pequenas e independentes em paralelo, nunca um mega-include 1:N. Sem
 * arrays gigantes: cada card carrega no máximo 1 registro "atual".
 */
export async function getClientOverview(
  id: string,
): Promise<ClientOverviewDTO> {
  const { client, tenantId, space } = await resolveClientAnchor(id);

  const [dealResult, contract, financeiro, taskSummary, meetingSummary] =
    await Promise.all([
      pickCurrentDeal(client.id, tenantId, space.id),
      pickCurrentContract(client.id, tenantId, space.id),
      getClientBillingSummary(client.id, tenantId, space.id),
      getClientTaskSummary(client.id, tenantId, space),
      getClientMeetingSummary(client.id, tenantId, space.id),
    ]);

  let dealSummary: ClientDealSummaryDTO | null = null;
  let proposalSummary: ClientProposalSummaryDTO | null = null;
  let proposalAmbiguous = false;

  // Proposta atual só é resolvida a partir do Deal atual (auditoria §12) —
  // se não há Deal atual, uma Proposal avulsa (dealId=null) NUNCA é eleita
  // arbitrariamente; ela só aparece na seção completa de Propostas.
  //
  // Correção pós-#296, item 7 (defesa em profundidade): filtra também por
  // `clientId: client.id` — um dado inconsistente (`Deal.clientId = A`,
  // mas alguma `Proposal.dealId` desse Deal com `Proposal.clientId = B`)
  // nunca entra na ficha comercial de A.
  if (dealResult.deal) {
    const proposals = await prisma.proposal.findMany({
      where: {
        dealId: dealResult.deal.id,
        tenantId,
        space: space.id,
        clientId: client.id,
        deletedAt: null,
      },
      select: {
        id: true,
        dealId: true,
        status: true,
        isCurrent: true,
        total: true,
        validUntil: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    const canonical = deriveCanonicalProposal(proposals);
    dealSummary = toDealSummary(
      dealResult.deal,
      canonical.proposal ? Number(canonical.proposal.total) : null,
    );
    if (canonical.proposal)
      proposalSummary = toProposalSummary(canonical.proposal);
    proposalAmbiguous = canonical.ambiguous;
  }

  return {
    client: {
      id: client.id,
      status: client.status,
      billingBlocked: client.billingBlocked,
      billingBlockedAt: client.billingBlockedAt
        ? client.billingBlockedAt.toISOString()
        : null,
    },
    deal: { current: dealSummary, kind: dealResult.kind },
    proposal: { current: proposalSummary, ambiguous: proposalAmbiguous },
    contract: { current: contract ? toContractSummary(contract) : null },
    financeiro,
    operacional: {
      tasksAbertas: taskSummary.tasksAbertas,
      proximaTask: taskSummary.proximaTask,
      meeting: meetingSummary,
    },
  };
}

/** Seção "Negócios" — paginada, projection própria (auditoria §18). */
export async function listClientDeals(
  id: string,
  page = 1,
): Promise<PaginatedResult<ClientDealSummaryDTO>> {
  const { client, tenantId, space } = await resolveClientAnchor(id);
  const safePage = clampPage(page);
  const where: Prisma.DealWhereInput = {
    clientId: client.id,
    tenantId,
    space: space.id,
    deletedAt: null,
  };
  const [total, rows] = await Promise.all([
    prisma.deal.count({ where }),
    prisma.deal.findMany({
      where,
      orderBy: { updatedAt: "desc" },
      skip: (safePage - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: DEAL_SUMMARY_SELECT,
    }),
  ]);
  const totals = await batchCanonicalProposalTotals(
    rows.map((d) => d.id),
    tenantId,
    space.id,
    client.id,
  );
  return {
    items: rows.map((d) => toDealSummary(d, totals.get(d.id) ?? null)),
    page: safePage,
    pageSize: PAGE_SIZE,
    total,
  };
}

/** Seção "Propostas" — todas as Proposals do Client (inclui `dealId=null`
 *  e alternativas não-canônicas; auditoria §19), paginada. */
export async function listClientProposals(
  id: string,
  page = 1,
): Promise<PaginatedResult<ClientProposalSummaryDTO>> {
  const { client, tenantId, space } = await resolveClientAnchor(id);
  const safePage = clampPage(page);
  const where: Prisma.ProposalWhereInput = {
    clientId: client.id,
    tenantId,
    space: space.id,
    deletedAt: null,
  };
  const [total, rows] = await Promise.all([
    prisma.proposal.count({ where }),
    prisma.proposal.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (safePage - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true,
        dealId: true,
        status: true,
        isCurrent: true,
        total: true,
        validUntil: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
  ]);
  return {
    items: rows.map(toProposalSummary),
    page: safePage,
    pageSize: PAGE_SIZE,
    total,
  };
}

/** Seção "Contratos" — inclui cancelados (só a leitura "atual" do overview
 *  os exclui; auditoria §13/§20), paginada, projection própria (nunca
 *  `signedIp`/`signedUserAgent`/`signedByDocument`/`signedByName`). */
export async function listClientContracts(
  id: string,
  page = 1,
): Promise<PaginatedResult<ClientContractSummaryDTO>> {
  const { client, tenantId, space } = await resolveClientAnchor(id);
  const safePage = clampPage(page);
  const where: Prisma.ContractWhereInput = {
    clientId: client.id,
    tenantId,
    space: space.id,
    deletedAt: null,
  };
  const [total, rows] = await Promise.all([
    prisma.contract.count({ where }),
    prisma.contract.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (safePage - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: CONTRACT_SUMMARY_SELECT,
    }),
  ]);
  return {
    items: rows.map(toContractSummary),
    page: safePage,
    pageSize: PAGE_SIZE,
    total,
  };
}

/** Seção "Financeiro" — só RECEIVABLE (auditoria §14/§21), paginada. Nunca
 *  consulta `Payment` (sem `clientId`, autoridade é sempre `Invoice`). */
export async function listClientInvoices(
  id: string,
  page = 1,
): Promise<PaginatedResult<ClientInvoiceSummaryDTO>> {
  const { client, tenantId, space } = await resolveClientAnchor(id);
  const safePage = clampPage(page);
  const where: Prisma.InvoiceWhereInput = {
    clientId: client.id,
    tenantId,
    space: space.id,
    type: "RECEIVABLE",
    deletedAt: null,
  };
  const [total, rows] = await Promise.all([
    prisma.invoice.count({ where }),
    prisma.invoice.findMany({
      where,
      orderBy: { dueDate: "desc" },
      skip: (safePage - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true,
        status: true,
        amount: true,
        dueDate: true,
        paidAt: true,
        proposalId: true,
        contractId: true,
      },
    }),
  ]);
  // Correção pós-#296, item 2: "vencido" é SEMPRE derivado aqui, com o
  // MESMO corte (`startOfDay()`) usado em `getClientBillingSummary` — o
  // browser nunca recalcula isso (fuso/relógio do cliente não é
  // autoridade), só consome o campo `overdue` já pronto.
  const today = startOfDay();
  return {
    items: rows.map((i) => ({
      id: i.id,
      status: i.status,
      type: "RECEIVABLE" as const,
      amount: Number(i.amount),
      dueDate: i.dueDate.toISOString(),
      paidAt: i.paidAt ? i.paidAt.toISOString() : null,
      proposalId: i.proposalId,
      contractId: i.contractId,
      overdue: i.status === "PENDING" && i.dueDate < today,
    })),
    page: safePage,
    pageSize: PAGE_SIZE,
    total,
  };
}

/** Seção "Tarefas" (auditoria §11/§16) — consulta direta ao Task, NUNCA
 *  `getBoard()` (que não pagina). Separação visual por `workContext`
 *  (CLIENT_OPERATIONAL/COMMERCIAL/legado-null) é responsabilidade da UI —
 *  nenhuma inferência de contexto acontece aqui (a policy do PR12
 *  permanece intocada). */
export async function listClientTasks(
  id: string,
  page = 1,
): Promise<PaginatedResult<ClientTaskSummaryDTO>> {
  const { client, tenantId, space } = await resolveClientAnchor(id);
  const safePage = clampPage(page);
  const where: Prisma.TaskWhereInput = {
    clientId: client.id,
    tenantId,
    space: space.id,
    deletedAt: null,
  };
  const [total, rows] = await Promise.all([
    prisma.task.count({ where }),
    prisma.task.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (safePage - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: TASK_SUMMARY_SELECT,
    }),
  ]);
  return {
    items: rows.map(toTaskSummary),
    page: safePage,
    pageSize: PAGE_SIZE,
    total,
  };
}

/** Seção "Reuniões" (auditoria §12/§17) — consulta direta ao Meeting,
 *  NUNCA `listMeetings()` (sem filtro/paginação hoje; não alterado neste
 *  PR). Título do Deal resolvido em lote (nunca N+1). */
export async function listClientMeetings(
  id: string,
  page = 1,
): Promise<PaginatedResult<ClientMeetingSummaryDTO>> {
  const { client, tenantId, space } = await resolveClientAnchor(id);
  const safePage = clampPage(page);
  const where: Prisma.MeetingWhereInput = {
    clientId: client.id,
    tenantId,
    space: space.id,
    deletedAt: null,
  };
  const [total, rows] = await Promise.all([
    prisma.meeting.count({ where }),
    prisma.meeting.findMany({
      where,
      orderBy: { startedAt: "desc" },
      skip: (safePage - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: MEETING_SUMMARY_SELECT,
    }),
  ]);
  const dealIds = [
    ...new Set(rows.map((r) => r.dealId).filter(Boolean)),
  ] as string[];
  const dealTitles = await batchDealTitles(
    dealIds,
    tenantId,
    space.id,
    client.id,
  );
  return {
    items: rows.map((m) => toMeetingSummary(m, dealTitles)),
    page: safePage,
    pageSize: PAGE_SIZE,
    total,
  };
}
