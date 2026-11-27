/**
 * Repositório do CRM — board por etapa, CRUD, soft delete e reordenação (DnD).
 * Escopado pelo espaço ativo. CRM Fase 2: etapas vêm do Pipeline configurável
 * do espaço, não mais de um enum fixo — ver lib/crm/pipelines.
 */

import { prisma } from "@backend/lib/prisma";
import type { Deal, Prisma } from "@prisma/client";
import {
  NotFoundError,
  BadRequestError,
  ConflictError,
} from "@backend/lib/api";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import type { SpaceId } from "@backend/lib/spaces/config";
import { extractNeedsFromOnboarding, type NeedSignal } from "./necessidades";
import {
  computeDiagnosisCompletion,
  computeSuggestedPrefill,
  mergeCommercialDiagnosis,
  mergeDigitalPresencePrefill,
  type CommercialDiagnosis,
  type CommercialDiagnosisPatch,
  type CommercialDiagnosisSuggestion,
  type DealCommercialDiagnosisView,
  type DigitalPresenceDiagnosisPrefill,
  type DigitalPresencePrefillField,
} from "./commercial-diagnosis";
import {
  computeClientQualification,
  QUALIFICATION_FIELD_LABELS,
  type ClientQualificationInput,
} from "@backend/lib/clientes/qualification";
import { findUniqueActiveStageBySlug } from "./pipelines/repository";
import {
  findOrCreateContactIdentity,
  type ContactIdentityResult,
} from "./contacts/identity";
import { deriveCanonicalProposal } from "@backend/lib/propostas/proposal-selection";
import {
  recommend,
  type RecommendableItem,
  type RecommendationResult,
} from "@backend/lib/precifica/recomendacao";
import {
  BOARD_CLOSED_DEFAULT,
  BOARD_CLOSED_MAX,
  DEAL_STAGE_LABELS,
  DEAL_TEMPERATURE_LABELS,
  TERMINAL_STAGES,
  type DealBoard,
  type DealDTO,
  type DealListFilters,
  type DealStage,
} from "./types";
import type { DealCreateInput, DealUpdateInput } from "./validation";
import { getDefaultPipeline, getPipeline } from "./pipelines/repository";
import type { PipelineDTO, PipelineStageDTO } from "./pipelines/types";
import { cancelProposalFollowUps } from "@backend/lib/comercial/follow-up";
import {
  logCommercialEvent,
  listCommercialEvents,
} from "@backend/lib/comercial/eventos";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { triggerAutomationsByType } from "@backend/lib/automacoes/repository";
import {
  DEAL_CREATED_AUTOMATION_TYPE,
  DEAL_WON_AUTOMATION_TYPE,
  DEAL_LOST_AUTOMATION_TYPE,
} from "@backend/lib/automacoes/types";
import { sendMetaPurchaseForWonDeal } from "@backend/lib/tracking/crmPurchase";
import { wonLostAtPatch } from "@backend/lib/crm/deals/core";
import { applyWonTransitionSideEffects } from "./wonTransition";
import { logWarn, logCritical } from "@backend/lib/observability/logger";
import { ensureKickoffTask } from "@backend/lib/clientes/kickoff";
import { ensureClientWelcomeEmail } from "@backend/lib/clientes/welcome";
import { RECOVERY_WINDOW_MS } from "./recovery-window";
import { acquireStageTransitionLock } from "./stage-lock";
import { assertManualStageChangeAllowed } from "@backend/lib/ciclo-vida/crm-guard";
import { isHttpUrl } from "@backend/lib/shared/url";

type DealWithRelations = Deal & {
  client?: { companyName: string } | null;
  contact?: { name: string } | null;
  assignee?: { name: string } | null;
  pipeline?: { name: string } | null;
  pipelineStage?: { name: string; color: string | null; slug: string } | null;
};

function dec(d: Prisma.Decimal | null): number | null {
  return d == null ? null : Number(d);
}

function toNeedsProfile(json: Prisma.JsonValue | null): NeedSignal[] | null {
  return Array.isArray(json) ? (json as unknown as NeedSignal[]) : null;
}

function toCommercialDiagnosis(
  json: Prisma.JsonValue | null,
): CommercialDiagnosis | null {
  return json && typeof json === "object" && !Array.isArray(json)
    ? (json as unknown as CommercialDiagnosis)
    : null;
}

export function toDealDTO(d: DealWithRelations): DealDTO {
  return {
    ...d,
    estimatedValue: dec(d.estimatedValue),
    budgetMonthly: dec(d.budgetMonthly),
    needsProfile: toNeedsProfile(d.needsProfile),
    commercialDiagnosis: toCommercialDiagnosis(d.commercialDiagnosis),
    nextActionAt: d.nextActionAt ? d.nextActionAt.toISOString() : null,
    createdAt: d.createdAt.toISOString(),
    updatedAt: d.updatedAt.toISOString(),
    deletedAt: d.deletedAt ? d.deletedAt.toISOString() : null,
    wonAt: d.wonAt ? d.wonAt.toISOString() : null,
    lostAt: d.lostAt ? d.lostAt.toISOString() : null,
    proposalRecoveryDeadline: d.proposalRecoveryDeadline
      ? d.proposalRecoveryDeadline.toISOString()
      : null,
    clientName: d.client?.companyName ?? null,
    contactName: d.contact?.name ?? null,
    assigneeName: d.assignee?.name ?? null,
    pipelineName: d.pipeline?.name ?? null,
    stageName: d.pipelineStage?.name ?? null,
    stageColor: d.pipelineStage?.color ?? null,
    stageSlug: d.pipelineStage?.slug ?? null,
  };
}

/**
 * Objeção/motivo de perda são soft-FK (CrmCatalogItem, sem @relation do
 * Prisma) — resolvidos em lote pra não virar N+1. Chamado depois de
 * `toDealDTO` em todo ponto que devolve DealDTO pra fora do repositório.
 */
async function attachCatalogNames(deals: DealDTO[]): Promise<DealDTO[]> {
  const ids = [
    ...new Set(
      deals
        .flatMap((d) => [d.objectionId, d.lossReasonId])
        .filter((v): v is string => Boolean(v)),
    ),
  ];
  if (ids.length === 0) return deals;
  const items = await prisma.crmCatalogItem.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true },
  });
  const nameById = new Map(items.map((i) => [i.id, i.name]));
  return deals.map((d) => ({
    ...d,
    objectionName: d.objectionId ? (nameById.get(d.objectionId) ?? null) : null,
    lossReasonName: d.lossReasonId
      ? (nameById.get(d.lossReasonId) ?? null)
      : null,
  }));
}

/**
 * Enriquece cada DealDTO com `commercialValue` (PR 6) — o total da
 * Proposal canônica/atual desse negócio, nunca a soma de alternativas.
 * Batch único (`dealId: {in: ids}`), nunca uma query por Deal — mesmo
 * princípio de `attachCatalogNames`. Só chamado hoje em `getDeal`
 * (1 negócio por vez): listagens em lote (board/Kanban) ainda não
 * consomem este campo, então não valia o custo de uma query extra por
 * carregamento de board.
 */
async function attachCommercialValues(deals: DealDTO[]): Promise<DealDTO[]> {
  if (deals.length === 0) return deals;
  const ids = deals.map((d) => d.id);
  const { tenantId, space } = deals[0];
  const proposals = await prisma.proposal.findMany({
    where: { dealId: { in: ids }, tenantId, space, deletedAt: null },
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
  return deals.map((d) => {
    const group = byDeal.get(d.id);
    const canonical = group ? deriveCanonicalProposal(group).proposal : null;
    return {
      ...d,
      commercialValue: canonical ? Number(canonical.total) : null,
    };
  });
}

function toPrismaData(input: DealCreateInput | DealUpdateInput) {
  // stage/pipelineId/stageId são resolvidos à parte (resolveStagePlacement) —
  // excluídos daqui pra não conflitar com o valor calculado.
  // `contactWhatsapp`/`contactName` só existem em `DealCreateInput`
  // (vinculação automática negócio↔contato, `validation.ts`) — nunca são
  // coluna de `Deal`; excluídos aqui pra não vazar pro Prisma como
  // "unknown argument". O cast é seguro: quando `input` é `DealUpdateInput`
  // os dois campos simplesmente não existem, e a checagem já foi feita
  // ANTES de chegar aqui (`createDeal` os consome pra resolver `contactId`,
  // que já vem pronto em `input` quando este helper roda).
  /* eslint-disable @typescript-eslint/no-unused-vars -- destructure só pra
     excluir campos que não são coluna de Deal; Prettier quebra isto em
     várias linhas, e eslint-disable-next-line só cobriria a primeira. */
  const {
    nextActionAt,
    stage,
    pipelineId,
    stageId,
    contactWhatsapp,
    contactName,
    ...rest
  } = input as DealCreateInput;
  /* eslint-enable @typescript-eslint/no-unused-vars */
  return {
    ...rest,
    ...(nextActionAt !== undefined
      ? { nextActionAt: nextActionAt ? new Date(nextActionAt) : null }
      : {}),
  };
}

// `wonLostAtPatch` mora no núcleo de negócio (Feature-017.3c-2), comum à
// agência e ao cliente SaaS: marca `wonAt`/`lostAt` só na ENTRADA da categoria.

/**
 * Dispara a automação (n8n) do ciclo de vida do negócio (CRM Fase 6 —
 * regras comerciais). Reaproveita `triggerAutomationsByType`, que já nunca
 * lança e já registra o AutomationRun — aqui só decide o payload.
 */
export async function notifyDealAutomation(
  space: SpaceId,
  type:
    | typeof DEAL_CREATED_AUTOMATION_TYPE
    | typeof DEAL_WON_AUTOMATION_TYPE
    | typeof DEAL_LOST_AUTOMATION_TYPE,
  deal: { id: string; title: string; clientName?: string | null },
): Promise<void> {
  // Feature-018.2: negócio que acompanha uma organização SaaS (CRM "SaaS
  // Gestão") nunca aciona n8n nem Meta da agência — nem por criação, ganho ou
  // perda. É o ponto único dos cinco chamadores abaixo.
  const saas = await prisma.deal.findUnique({
    where: { id: deal.id },
    select: { saasOrganizationId: true, tenantId: true },
  });
  if (saas?.saasOrganizationId) return;
  // Feature-017.3 (B3): negócio que mora no tenant de uma organização SaaS
  // também nunca aciona a agência — inclusive fora de uma requisição (cron,
  // reprocesso), onde não há escopo de tenant para a trava de
  // `triggerAutomationsByType`.
  if (
    saas &&
    (await prisma.saasOrganization.count({
      where: { tenantId: saas.tenantId },
    })) > 0
  ) {
    return;
  }
  await triggerAutomationsByType(space, type, {
    dealId: deal.id,
    title: deal.title,
    clientName: deal.clientName ?? null,
  });
  if (type === DEAL_WON_AUTOMATION_TYPE) {
    await sendMetaPurchaseForWonDeal(deal.id);
  }
}

const dealInclude = {
  client: { select: { companyName: true } },
  contact: { select: { name: true } },
  assignee: { select: { name: true } },
  pipeline: { select: { name: true } },
  pipelineStage: { select: { name: true, color: true, slug: true } },
} satisfies Prisma.DealInclude;

/**
 * Quando `lossReasonId` vem de um catálogo (DealForm/DealDetail selecionam,
 * não digitam), espelha o nome no campo `lossReason` (texto livre legado) —
 * assim qualquer lugar que ainda lê `lossReason` (ex.: aba "Visão geral" do
 * detalhe) continua mostrando o motivo, sem precisar saber que existe um
 * `lossReasonId` estruturado por trás.
 */
async function resolveLossReasonText(
  lossReasonId: string | undefined,
): Promise<string | undefined> {
  if (!lossReasonId) return undefined;
  const item = await prisma.crmCatalogItem.findUnique({
    where: { id: lossReasonId },
    select: { name: true },
  });
  return item?.name;
}

/**
 * Resolve pipeline+etapa de destino a partir do input recebido (CRM Fase 2).
 * Prioridade: `stageId` explícito > `stage` legado (casa por categoria no
 * pipeline alvo) > etapa inicial do pipeline. `pipelineId` explícito >
 * pipeline padrão do espaço. Devolve também o `stage` (enum) derivado da
 * categoria da etapa escolhida — mantém DEAL_STAGE_LABELS/radar/follow-up
 * funcionando sem mudança.
 */
async function resolveStagePlacement(
  tenantId: string,
  space: string,
  input: { pipelineId?: string; stageId?: string; stage?: DealDTO["stage"] },
  fallbackPipelineId?: string,
): Promise<{ pipelineId: string; stageId: string; stage: DealDTO["stage"] }> {
  const pipeline: PipelineDTO | null = input.pipelineId
    ? await getPipeline(tenantId, space, input.pipelineId)
    : fallbackPipelineId
      ? await getPipeline(tenantId, space, fallbackPipelineId)
      : await getDefaultPipeline(tenantId, space);
  if (!pipeline) throw new NotFoundError("Pipeline não encontrado.");
  if (pipeline.stages.length === 0) {
    throw new BadRequestError("Este pipeline não tem etapas configuradas.");
  }

  let stage: PipelineStageDTO | undefined;
  if (input.stageId) {
    stage = pipeline.stages.find((s) => s.id === input.stageId);
    if (!stage)
      throw new BadRequestError("Etapa não pertence a este pipeline.");
  } else if (input.stage) {
    stage = pipeline.stages.find((s) => s.category === input.stage);
  }
  if (!stage) {
    stage = pipeline.stages.find((s) => s.isInitial) ?? pipeline.stages[0];
  }

  return { pipelineId: pipeline.id, stageId: stage.id, stage: stage.category };
}

export async function getBoard(
  pipelineId: string | undefined,
  filters: DealListFilters = {},
  { closedLimit }: { closedLimit?: number } = {},
): Promise<DealBoard> {
  const space = await getActiveSpaceId();
  const tenantId = await getCurrentTenantId();
  const pipeline = pipelineId
    ? await getPipeline(tenantId, space, pipelineId)
    : await getDefaultPipeline(tenantId, space);
  if (!pipeline) throw new NotFoundError("Pipeline não encontrado.");

  const where: Prisma.DealWhereInput = {
    tenantId,
    space,
    pipelineId: pipeline.id,
    deletedAt: null,
  };
  if (filters.clientId) where.clientId = filters.clientId;
  if (filters.assigneeId) where.assigneeId = filters.assigneeId;
  if (filters.stageId) where.stageId = filters.stageId;
  if (filters.temperature) where.temperature = filters.temperature;
  if (filters.tag) where.tagNames = { has: filters.tag };
  // Igualdade exata: a UI só oferece valores REAIS já usados no board (nunca
  // uma lista de categorias inventada) — ver o comentário de `source` em
  // `DealListFilters`.
  if (filters.source) where.source = filters.source;
  if (filters.nextAction === "OVERDUE") {
    // Mesmo critério de "atrasado" já usado no card do Kanban
    // (`DealCard.tsx`, `overdue`) — reaproveitado aqui, não reinventado.
    where.nextActionAt = { lt: new Date() };
    where.stage = { notIn: TERMINAL_STAGES };
  } else if (filters.nextAction === "NONE") {
    where.nextActionAt = null;
  }
  if (filters.q) {
    const q = filters.q.trim();
    where.OR = [
      { title: { contains: q, mode: "insensitive" } },
      // "Busca por nome/empresa" — nome do negócio já cobria; empresa é o
      // Client vinculado (`Client.companyName`), que faltava aqui.
      { client: { companyName: { contains: q, mode: "insensitive" } } },
      { source: { contains: q, mode: "insensitive" } },
      { interest: { contains: q, mode: "insensitive" } },
    ];
  }

  // Feature-045.5: colunas abertas inteiras; Ganho/Perdido só com os
  // `limit` mais recentes (o fim da coluna: o fechado entra por último) e o
  // total da coluna inteira, contado no banco.
  const pedido =
    closedLimit !== undefined && Number.isFinite(closedLimit)
      ? Math.floor(closedLimit)
      : BOARD_CLOSED_DEFAULT;
  const limit = Math.min(Math.max(1, pedido), BOARD_CLOSED_MAX);
  const closedIds = pipeline.stages
    .filter((s) => TERMINAL_STAGES.includes(s.category))
    .map((s) => s.id);
  const [openRows, closed] = await Promise.all([
    prisma.deal.findMany({
      where: { AND: [where, { stageId: { notIn: closedIds } }] },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      include: dealInclude,
    }),
    Promise.all(
      closedIds.map(async (stageId) => {
        const columnWhere = { AND: [where, { stageId }] };
        const [tail, agg] = await Promise.all([
          prisma.deal.findMany({
            where: columnWhere,
            orderBy: [{ position: "desc" }, { createdAt: "desc" }],
            include: dealInclude,
            take: limit,
          }),
          prisma.deal.aggregate({
            where: columnWhere,
            _count: { _all: true },
            _sum: { estimatedValue: true },
          }),
        ]);
        return { stageId, rows: tail.reverse(), agg };
      }),
    ),
  ]);

  const rows = [...openRows, ...closed.flatMap((c) => c.rows)];
  const columns: Record<string, DealDTO[]> = {};
  for (const s of pipeline.stages) columns[s.id] = [];
  const dtos = await attachCatalogNames(rows.map(toDealDTO));
  for (const dto of dtos) {
    if (dto.stageId && columns[dto.stageId]) columns[dto.stageId].push(dto);
  }
  const totals: NonNullable<DealBoard["totals"]> = {};
  for (const c of closed) {
    totals[c.stageId] = {
      count: c.agg._count._all,
      value: Number(c.agg._sum.estimatedValue ?? 0),
    };
  }
  return { pipeline, columns, totals };
}

/**
 * Lista LEVE e limitada de negócios pra busca em selects que não podem
 * carregar o board inteiro (PR10 — StartMeetingModal; `getBoard` volta TODAS
 * as colunas/deals do pipeline, pesado demais pra um `<select>` de
 * contexto). Exclui etapas terminais (WON/LOST — negócio fechado não é
 * contexto útil pra iniciar uma nova reunião) e não faz `include` nenhum
 * além do necessário pro select (`clientId` só pra pré-seleção visual no
 * client, nunca fonte de verdade — isso continua sendo resolvido no
 * servidor por `resolveMeetingContext`).
 */
/**
 * Hotfix pós-#290: `stage: { notIn: TERMINAL_STAGES }` foi removido — Deals
 * WON/LOST também são contexto válido pra uma reunião (ex.: Kickoff do PR11
 * acontece DEPOIS do fechamento; Meeting é contexto histórico/operacional,
 * nunca uma transição comercial). `clientName` é resolvido em UMA query
 * batch (nunca por Deal) e sempre escopado por tenant/space — nunca via
 * `include`/relation, que vazaria um Client de outro tenant se `Deal.clientId`
 * apontasse pra um id de fora do escopo (debt pré-existente de `createDeal`,
 * não corrigido aqui, mas não deve ser propagado pra esta leitura nova).
 * Total: no máximo 2 queries (Deal + Client em lote), nunca N+1.
 */
export async function listDealOptions(
  q: string | undefined,
  limit = 25,
): Promise<
  {
    id: string;
    title: string;
    clientId: string | null;
    clientName: string | null;
  }[]
> {
  const space = await getActiveSpaceId();
  const tenantId = await getCurrentTenantId();
  const deals = await prisma.deal.findMany({
    where: {
      tenantId,
      space,
      deletedAt: null,
      ...(q?.trim()
        ? { title: { contains: q.trim(), mode: "insensitive" } }
        : {}),
    },
    select: { id: true, title: true, clientId: true },
    orderBy: { createdAt: "desc" },
    take: Math.min(Math.max(limit, 1), 30),
  });

  const clientIds = [
    ...new Set(deals.map((d) => d.clientId).filter(Boolean)),
  ] as string[];
  const clients = clientIds.length
    ? await prisma.client.findMany({
        where: { id: { in: clientIds }, tenantId, space, deletedAt: null },
        select: { id: true, companyName: true },
      })
    : [];
  const clientNameById = new Map(clients.map((c) => [c.id, c.companyName]));

  return deals.map((d) => ({
    id: d.id,
    title: d.title,
    clientId: d.clientId,
    // Client fora do tenant/space (debt pré-existente de `createDeal`) nunca
    // vaza aqui — o `clientId` continua indo pro caller, mas sem o nome.
    clientName: d.clientId ? (clientNameById.get(d.clientId) ?? null) : null,
  }));
}

export async function getDeal(
  id: string,
  spaceOverride?: SpaceId,
): Promise<DealDTO | null> {
  const space = spaceOverride ?? (await getActiveSpaceId());
  const tenantId = await getCurrentTenantId();
  const d = await prisma.deal.findFirst({
    where: { id, tenantId, space, deletedAt: null },
    include: dealInclude,
  });
  if (!d) return null;
  const [dto] = await attachCommercialValues(
    await attachCatalogNames([toDealDTO(d)]),
  );
  return dto;
}

export async function createDeal(
  input: DealCreateInput,
  userId?: string,
  spaceOverride?: SpaceId,
): Promise<DealDTO> {
  const space = spaceOverride ?? (await getActiveSpaceId());
  const tenantId = await getCurrentTenantId();
  const placement = await resolveStagePlacement(tenantId, space, input);
  // Client Activation/Conversion (Fase 9-PR2): Ganho só pode vir do financial
  // gate (Invoice PAID → advanceDealAfterInitialChargeSettled → markDealWon)
  // — nunca do CRUD comercial genérico. Um negócio não nasce já Ganho.
  if (placement.stage === "WON") {
    throw new BadRequestError(
      "Não é possível criar um negócio já como Ganho — isso acontece automaticamente depois da confirmação do pagamento.",
    );
  }
  const lossReasonText = await resolveLossReasonText(input.lossReasonId);
  const count = await prisma.deal.count({
    where: { stageId: placement.stageId, deletedAt: null },
  });

  // Vinculação automática negócio↔contato por WhatsApp — só quando o
  // caller NÃO escolheu um contato manualmente (`contactId` ausente). Quem
  // já usa o fluxo manual (dropdown/modal do `DealForm`, ou o import de
  // prospecção, que nunca envia `contactWhatsapp`) passa direto por aqui
  // sem nenhum efeito — "preservar criação manual e integrações
  // existentes".
  let contactIdentity: ContactIdentityResult | null = null;
  if (!input.contactId && input.contactWhatsapp) {
    contactIdentity = await findOrCreateContactIdentity({
      tenantId,
      space,
      whatsapp: input.contactWhatsapp,
      name: input.contactName,
      // Só o hint que o próprio payload já carrega — nunca inferido. Ver
      // "Criar/vincular cliente apenas quando aplicável ao fluxo
      // existente": esta função NÃO decide `Deal.clientId`, só usa o que
      // já viria de qualquer forma pra checar/gravar a empresa do contato.
      clientId: input.clientId,
      origin: "crm-deal-create",
    });
  }

  const d = await prisma.deal.create({
    data: {
      ...(toPrismaData(input) as Prisma.DealUncheckedCreateInput),
      tenantId,
      space,
      pipelineId: placement.pipelineId,
      stageId: placement.stageId,
      stage: placement.stage,
      position: count,
      createdById: userId ?? null,
      ...(contactIdentity ? { contactId: contactIdentity.contact.id } : {}),
      ...(lossReasonText !== undefined ? { lossReason: lossReasonText } : {}),
    },
    include: dealInclude,
  });
  const dto = toDealDTO(d);
  await logCommercialEvent({
    tenantId,
    space,
    type: "deal.created",
    message: `Negócio "${dto.title}" criado${dto.clientName ? ` (${dto.clientName})` : ""}.`,
    dealId: dto.id,
    userId,
  });
  if (contactIdentity) {
    // "Sinalizar para revisão manual" (conflito) usa a MESMA timeline que
    // já existe pro negócio — nenhuma fila/tela nova. `deal.contact_linked`
    // reaproveita o tipo que `updateDeal` já usa pra troca de contato
    // manual (mesmo vocabulário de evento pros dois caminhos).
    await logCommercialEvent({
      tenantId,
      space,
      type: contactIdentity.conflict
        ? "deal.contact_identity_conflict"
        : "deal.contact_linked",
      message: contactIdentity.conflict
        ? "Telefone informado já pertence a um contato de outra empresa (ou a mais de um contato) — um contato novo foi criado e vinculado a este negócio, sem reutilizar o(s) existente(s). Revise manualmente antes de prosseguir."
        : `Contato ${contactIdentity.created ? "criado" : "encontrado"} automaticamente pelo WhatsApp e vinculado a este negócio.`,
      dealId: dto.id,
      userId,
      metadata: {
        contactId: contactIdentity.contact.id,
        created: contactIdentity.created,
        conflict: contactIdentity.conflict,
      },
    });
  }
  await notifyDealAutomation(space, DEAL_CREATED_AUTOMATION_TYPE, dto);
  return dto;
}

/** Registra na timeline os campos "importantes" que mudaram (§3 do briefing). */
async function logDealChanges(
  before: DealDTO,
  after: DealDTO,
  userId?: string,
): Promise<void> {
  if (before.stageId !== after.stageId) {
    await logCommercialEvent({
      tenantId: after.tenantId,
      space: after.space,
      type: "deal.stage_changed",
      message: `Etapa alterada de "${before.stageName ?? DEAL_STAGE_LABELS[before.stage]}" para "${after.stageName ?? DEAL_STAGE_LABELS[after.stage]}".`,
      dealId: after.id,
      userId,
      metadata: { from: before.stageId, to: after.stageId },
    });
  }
  if (before.assigneeId !== after.assigneeId) {
    await logCommercialEvent({
      tenantId: after.tenantId,
      space: after.space,
      type: "deal.assignee_changed",
      message: after.assigneeName
        ? `Responsável alterado para ${after.assigneeName}.`
        : "Responsável removido.",
      dealId: after.id,
      userId,
      metadata: { from: before.assigneeId, to: after.assigneeId },
    });
  }
  if (before.temperature !== after.temperature) {
    await logCommercialEvent({
      tenantId: after.tenantId,
      space: after.space,
      type: "deal.temperature_changed",
      message: `Temperatura alterada para ${after.temperature ? DEAL_TEMPERATURE_LABELS[after.temperature] : "não definida"}.`,
      dealId: after.id,
      userId,
      metadata: { from: before.temperature, to: after.temperature },
    });
  }
  if (before.estimatedValue !== after.estimatedValue) {
    await logCommercialEvent({
      tenantId: after.tenantId,
      space: after.space,
      type: "deal.value_changed",
      message: `Valor estimado alterado.`,
      dealId: after.id,
      userId,
      metadata: { from: before.estimatedValue, to: after.estimatedValue },
    });
  }
  if (before.contactId !== after.contactId) {
    await logCommercialEvent({
      tenantId: after.tenantId,
      space: after.space,
      type: "deal.contact_linked",
      message: after.contactName
        ? `Contato principal vinculado: ${after.contactName}.`
        : "Contato principal removido.",
      dealId: after.id,
      userId,
      metadata: { from: before.contactId, to: after.contactId },
    });
  }
  if (before.objectionId !== after.objectionId) {
    await logCommercialEvent({
      tenantId: after.tenantId,
      space: after.space,
      type: "deal.objection_changed",
      message: after.objectionName
        ? `Objeção principal: ${after.objectionName}.`
        : "Objeção principal removida.",
      dealId: after.id,
      userId,
      metadata: { from: before.objectionId, to: after.objectionId },
    });
  }
}

export async function updateDeal(
  id: string,
  input: DealUpdateInput,
  userId?: string,
): Promise<DealDTO> {
  const existing = await getDeal(id);
  if (!existing) throw new NotFoundError("Negócio não encontrado");

  const wantsStageChange =
    input.stageId !== undefined ||
    input.pipelineId !== undefined ||
    input.stage !== undefined;
  const placement = wantsStageChange
    ? await resolveStagePlacement(
        existing.tenantId,
        existing.space,
        input,
        existing.pipelineId ?? undefined,
      )
    : null;
  const lossReasonText =
    input.lossReasonId !== undefined
      ? await resolveLossReasonText(input.lossReasonId)
      : undefined;

  const targetStage = placement?.stage ?? existing.stage;
  const entersWon = existing.stage !== "WON" && targetStage === "WON";
  // Client Activation/Conversion (Fase 9-PR2): Ganho só pode vir do financial
  // gate — nunca do CRUD comercial genérico (edição via modal/API). Um Deal
  // que JÁ está WON segue podendo receber qualquer outra alteração normal
  // (não bloqueado: `entersWon` só é true numa transição NOVA pra WON).
  if (entersWon) {
    throw new BadRequestError(
      "Não é possível marcar este negócio como Ganho diretamente — isso acontece automaticamente depois da confirmação do pagamento.",
    );
  }
  // PR 8 (item 6): Perdido só pode vir da ação dedicada
  // `markDealLostWithReason` — exige motivo válido no servidor. O PATCH
  // genérico nunca mais grava LOST (mesmo espírito do `entersWon` acima).
  const entersLost = existing.stage !== "LOST" && targetStage === "LOST";
  if (entersLost) {
    throw new BadRequestError(
      'Use a ação "Marcar como perdido" e informe o motivo.',
    );
  }

  // PR 8 (item 5): só participa do lock de transição de etapa quando há
  // mudança de etapa de fato — um PATCH que só altera campos comuns (sem
  // `placement`) continua o caminho rápido de sempre, sem travar nada. O
  // lock existe pra serializar contra o sweep automático de LOST e as
  // ações dedicadas (Renegociar/Marcar como perdido), que disputam o MESMO
  // recurso (a etapa deste Deal).
  let d: DealWithRelations;
  if (placement) {
    d = await prisma.$transaction(
      async (tx) => {
        await acquireStageTransitionLock(
          tx,
          existing.tenantId,
          existing.space,
          id,
        );

        // Hotfix final PR 8 (item 2): releitura COMPLETA sob o lock —
        // `existing`/`placement`, acima, foram computados ANTES do lock;
        // um WON/LOST concorrente (ex.: o sweep automático de LOST, ou o
        // financial gate) pode ter acontecido nesse meio-tempo. Decidir a
        // escrita com base no snapshot pré-lock reanimaria um Deal já
        // terminal — a checagem AUTORITATIVA é sempre esta, feita AGORA,
        // sob o lock, nunca a `entersWon`/`entersLost` calculada antes
        // (que continuam valendo como rejeição rápida do caso óbvio, sem
        // nem abrir a transação).
        const fresh = await tx.deal.findFirst({
          where: {
            id,
            tenantId: existing.tenantId,
            space: existing.space,
            deletedAt: null,
          },
        });
        if (!fresh) {
          throw new NotFoundError("Negócio não encontrado.");
        }

        // Hotfix final PR 8 (item 3, revisão do hotfix anterior): o
        // formulário reenvia `stageId` mesmo quando o usuário só mudou
        // outro campo (título, responsável, notas...) — `wantsStageChange`/
        // `placement` ficam truthy sem que exista uma transição de etapa
        // REAL sendo pedida. A pergunta certa nunca é "o Deal já é
        // WON/LOST?", e sim "o alvo RESOLVIDO (pré-lock) é DIFERENTE do
        // `stageId`/`pipelineId` FRESCO atual?" — comparado contra o
        // FRESCO (nunca `existing`), pra também pegar corretamente o caso
        // de uma transição concorrente real ter mudado o Deal nesse
        // meio-tempo.
        const actualStageTransition =
          placement.stageId !== fresh.stageId ||
          placement.pipelineId !== fresh.pipelineId;

        if (!actualStageTransition) {
          // Sem transição real: mesma etapa/pipeline de sempre — mesmo
          // que o Deal já seja WON/LOST, edição normal dos demais campos
          // é permitida (nunca mexe em wonAt/lostAt/recovery deadline,
          // nunca roda side effect de troca de etapa, nunca loga uma
          // troca de etapa que não aconteceu).
          return tx.deal.update({
            where: { id },
            data: {
              ...(toPrismaData(input) as Prisma.DealUncheckedUpdateInput),
              ...(lossReasonText !== undefined
                ? { lossReason: lossReasonText }
                : {}),
            },
            include: dealInclude,
          });
        }

        // Daqui pra baixo: transição de etapa REAL sendo pedida — todo o
        // resto das checagens (terminal fresco, conflito de concorrência,
        // etapa alvo válida) se aplica.
        if (fresh.stage === "WON" || fresh.stage === "LOST") {
          throw new ConflictError(
            "Este negócio já está em uma etapa final (Ganho ou Perdido) — a página foi recarregada com o estado atual.",
          );
        }
        // `placement` foi resolvido a partir do `existing.pipelineId`/
        // `existing.stageId` pré-lock — se a etapa/pipeline atual do Deal
        // mudou nesse meio-tempo (outra ação concorrente moveu o card),
        // a intenção antiga não pode ser aplicada cegamente sobre o
        // estado novo: falha com conflito, nunca aplica por cima.
        if (
          fresh.stageId !== existing.stageId ||
          fresh.pipelineId !== existing.pipelineId
        ) {
          throw new ConflictError(
            "Este negócio foi alterado por outra ação enquanto você editava — recarregue e tente novamente.",
          );
        }

        const freshCurrentStage = fresh.stageId
          ? await tx.pipelineStage.findFirst({
              where: {
                id: fresh.stageId,
                pipelineId: fresh.pipelineId ?? undefined,
                pipeline: {
                  tenantId: existing.tenantId,
                  space: existing.space,
                },
              },
              select: { slug: true },
            })
          : null;
        // `actualStageTransition` já garante `placement.stageId !==
        // fresh.stageId` — nunca precisa reconferir aqui.
        const leavesRenegotiation = freshCurrentStage?.slug === "renegociacao";

        // Etapa ALVO revalidada sob o lock: ativa, do MESMO pipeline
        // esperado, do MESMO tenant/space — concorrência real (alguém
        // desativou/moveu a etapa entre a resolução pré-lock e agora)
        // nunca pode gravar o Deal numa etapa que já deixou de ser válida.
        const targetStageFresh = await tx.pipelineStage.findFirst({
          where: {
            id: placement.stageId,
            pipelineId: placement.pipelineId,
            active: true,
            pipeline: { tenantId: existing.tenantId, space: existing.space },
          },
        });
        if (!targetStageFresh) {
          throw new ConflictError(
            "A etapa de destino não está mais disponível — recarregue e tente novamente.",
          );
        }
        // Reafirma entersWon/entersLost com a categoria FRESCA da etapa
        // alvo (nunca a `placement.stage` pré-lock) — mesmo espírito do
        // guard de cima, mas contra o dado que realmente vai ser gravado.
        if (targetStageFresh.category === "WON") {
          throw new BadRequestError(
            "Não é possível marcar este negócio como Ganho diretamente — isso acontece automaticamente depois da confirmação do pagamento.",
          );
        }
        if (targetStageFresh.category === "LOST") {
          throw new BadRequestError(
            'Use a ação "Marcar como perdido" e informe o motivo.',
          );
        }
        // Ciclo de vida (PR 4A): etapas de teste/pagamento só o servidor move.
        await assertManualStageChangeAllowed(tx, {
          from: { slug: freshCurrentStage?.slug, pipelineId: fresh.pipelineId },
          to: {
            slug: targetStageFresh.slug,
            pipelineId: targetStageFresh.pipelineId,
          },
        });

        return tx.deal.update({
          where: { id },
          data: {
            ...(toPrismaData(input) as Prisma.DealUncheckedUpdateInput),
            pipelineId: targetStageFresh.pipelineId,
            stageId: targetStageFresh.id,
            stage: targetStageFresh.category,
            ...(lossReasonText !== undefined
              ? { lossReason: lossReasonText }
              : {}),
            ...wonLostAtPatch(fresh.stage, targetStageFresh.category),
            ...(leavesRenegotiation ? { proposalRecoveryDeadline: null } : {}),
          },
          include: dealInclude,
        });
      },
      { timeout: 15_000 },
    );
  } else {
    d = await prisma.deal.update({
      where: { id },
      data: {
        ...(toPrismaData(input) as Prisma.DealUncheckedUpdateInput),
        ...(lossReasonText !== undefined ? { lossReason: lossReasonText } : {}),
      },
      include: dealInclude,
    });
  }

  const [dto] = await attachCatalogNames([toDealDTO(d)]);
  await logDealChanges(existing, dto, userId);
  return dto;
}

/**
 * Invariante central de entrada de etapa (PR 5 — Qualificação, §9): nunca
 * confia só no botão da UI — chamada tanto pelo DnD (`moveDeal`, abaixo)
 * quanto pelas ações dedicadas (`concludeDiagnosis`/`concludeQualification`),
 * então nenhum caminho (arrastar card, API, ação server-controlled) consegue
 * contornar a regra. Identifica a etapa alvo por SLUG (nunca por
 * `stage`/categoria — Diagnóstico e Qualificação compartilham `DIAGNOSIS`).
 * `client` é opcional: quando quem chama já tem o Client em mãos (ex.: sob
 * lock, já relido), evita um segundo SELECT; `moveDeal` (sem lock) deixa
 * undefined e esta função busca sozinha.
 */
async function assertCanEnterStage(
  targetSlug: string,
  deal: {
    commercialDiagnosis: Prisma.JsonValue | null;
    clientId: string | null;
  },
  tenantId: string,
  space: string,
  client?: ClientQualificationInput | null,
): Promise<void> {
  if (targetSlug === "qualificacao") {
    const completion = computeDiagnosisCompletion(
      toCommercialDiagnosis(deal.commercialDiagnosis),
    );
    if (completion.state !== "concluido") {
      throw new BadRequestError(
        "O Diagnóstico comercial precisa estar concluído (11/11) antes de avançar para Qualificação.",
      );
    }
  }
  if (targetSlug === "negociacao") {
    if (!deal.clientId) {
      throw new BadRequestError(
        "O negócio precisa ter um cliente vinculado antes de avançar para Negociação.",
      );
    }
    const resolvedClient =
      client !== undefined
        ? client
        : await prisma.client.findFirst({
            where: { id: deal.clientId, tenantId, space, deletedAt: null },
            select: {
              personType: true,
              cpfCnpj: true,
              companyName: true,
              email: true,
              whatsapp: true,
              contactName: true,
            },
          });
    const result = computeClientQualification(resolvedClient);
    if (!result.qualified) {
      const labels = result.missing
        .filter((f) => f !== "client")
        .map((f) => QUALIFICATION_FIELD_LABELS[f]);
      throw new BadRequestError(
        `Cliente com cadastro incompleto para avançar para Negociação: ${labels.join(", ")}.`,
      );
    }
  }
}

/** Move o negócio pra `stageId` no índice `position` e renumera a coluna. */
export async function moveDeal(
  id: string,
  stageId: string,
  position: number,
  userId?: string,
): Promise<void> {
  const space = await getActiveSpaceId();
  const tenantId = await getCurrentTenantId();
  const moved = await prisma.deal.findFirst({
    where: { id, tenantId, space, deletedAt: null },
    include: { client: { select: { companyName: true } } },
  });
  if (!moved) throw new NotFoundError("Negócio não encontrado");

  const targetStage = await prisma.pipelineStage.findFirst({
    where: { id: stageId, pipeline: { tenantId, space } },
  });
  if (!targetStage) throw new BadRequestError("Etapa inválida.");

  // Client Activation/Conversion (Fase 9-PR2): arrastar no Kanban nunca pode
  // concluir financeiramente uma venda — Ganho só vem do financial gate.
  // Redesenho completo do DnD (impedir soltar na coluna Ganho na UI) fica
  // pra depois; aqui só fecha a transição terminal no servidor.
  if (moved.stage !== "WON" && targetStage.category === "WON") {
    throw new BadRequestError(
      "Não é possível mover um negócio para Ganho diretamente — isso acontece automaticamente depois da confirmação do pagamento.",
    );
  }
  // PR 8 (item 6): mesmo bloqueio pra Perdido — só a ação dedicada
  // `markDealLostWithReason` (exige motivo) pode gravar LOST.
  if (moved.stage !== "LOST" && targetStage.category === "LOST") {
    throw new BadRequestError(
      'Use a ação "Marcar como perdido" e informe o motivo.',
    );
  }

  // PR 5 (revisão final #253, item 3): Qualificação e Negociação são
  // transições SERVER-CONTROLLED — só `concludeDiagnosis`/
  // `concludeQualification` podem movê-las pra lá, porque só essas ações
  // garantem lock+idempotência+o evento `deal.qualification_completed`.
  // Validar o mesmo critério aqui (Diagnóstico 11/11 / Client qualificado)
  // não bastaria: o card arrastado passaria pela validação mas contornaria
  // lock/evento/idempotência mesmo assim — por isso é bloqueio categórico,
  // nunca uma segunda checagem. Só se aplica quando a etapa MUDA de fato —
  // reordenar dentro da MESMA coluna (Qualificação ou Negociação) continua
  // permitido, assim como toda outra transição de etapa por DnD.
  if (moved.stageId !== stageId) {
    if (targetStage.slug === "qualificacao") {
      throw new BadRequestError(
        'Não é possível mover este negócio direto para Qualificação arrastando o card. Use a ação "Concluir Diagnóstico".',
      );
    }
    if (targetStage.slug === "negociacao") {
      throw new BadRequestError(
        'Não é possível mover este negócio direto para Negociação arrastando o card. Use a ação "Concluir Qualificação".',
      );
    }
  }

  const others = await prisma.deal.findMany({
    where: { stageId, deletedAt: null, NOT: { id } },
    orderBy: { position: "asc" },
    select: { id: true },
  });

  const ordered = others.map((o) => o.id);
  const idx = Math.min(Math.max(0, position), ordered.length);
  ordered.splice(idx, 0, id);

  // PR 8 (item 5): lock adquirido como 1ª instrução da transação — nunca
  // WON aqui (rejeitado acima), LOST também não (rejeitado acima) — só
  // trava pra serializar contra o sweep automático/ações dedicadas que
  // disputam a MESMA etapa deste Deal.
  //
  // Hotfix pós-#274 (item 4): a transação PRECISA devolver explicitamente
  // se a etapa REALMENTE mudou (`stageChanged`, decidido só com estado
  // FRESCO sob o lock) — o código pós-transação, abaixo, nunca mais decide
  // side effects (logar evento, cancelar follow-up, notificar automação)
  // comparando `moved.stageId` (snapshot PRÉ-lock) contra `stageId`. Sem
  // isso: se a Requisição B move o Deal pra `stageId=Y` e commita enquanto
  // a Requisição A (que também pedia `Y`) esperava o MESMO lock, quando A
  // finalmente entra, `fresh.stageId` já é `Y` — a escrita de A vira
  // corretamente um no-op (`actualStageTransition=false`), mas o código
  // pós-transação de A, comparando contra o `moved.stageId` (X, capturado
  // ANTES do lock, antes de B mover), concluiria erroneamente que "mudou
  // de X pra Y" e logaria um 2º `deal.stage_changed` falso.
  const outcome = await prisma.$transaction(
    async (tx) => {
      await acquireStageTransitionLock(tx, tenantId, space, id);

      // Hotfix final PR 8 (item 2): releitura COMPLETA sob o lock —
      // `moved`/`targetStage`, acima, foram lidos ANTES do lock; um
      // WON/LOST concorrente (sweep automático, financial gate) ou um
      // outro move pro MESMO Deal pode ter acontecido nesse meio-tempo.
      // Esta é a checagem AUTORITATIVA — nunca reanima um terminal fresco
      // nem aplica cegamente uma intenção calculada sobre estado velho.
      const fresh = await tx.deal.findFirst({
        where: { id, tenantId, space, deletedAt: null },
      });
      if (!fresh) {
        throw new NotFoundError("Negócio não encontrado.");
      }

      // Hotfix final PR 8 (item 3, revisão do hotfix anterior): reordenar
      // DENTRO da mesma coluna (`stageId` igual ao atual — arrastar o
      // card só pra outra posição, mesma etapa) nunca é uma transição de
      // etapa real. Mesmo Deal já WON/LOST continua podendo ser
      // reposicionado; o bloqueio de reanimação abaixo só se aplica
      // quando o alvo REALMENTE difere do estado fresco.
      const actualStageTransition = stageId !== fresh.stageId;

      if (actualStageTransition) {
        if (fresh.stage === "WON" || fresh.stage === "LOST") {
          throw new ConflictError(
            "Este negócio já está em uma etapa final (Ganho ou Perdido) — a página foi recarregada com o estado atual.",
          );
        }
        if (
          fresh.stageId !== moved.stageId ||
          fresh.pipelineId !== moved.pipelineId
        ) {
          throw new ConflictError(
            "Este negócio foi alterado por outra ação enquanto você arrastava o card — recarregue e tente novamente.",
          );
        }

        // Etapa ALVO revalidada sob o lock: ativa, mesmo tenant/space —
        // concorrência real (etapa desativada entre a leitura pré-lock e
        // agora) nunca pode gravar o Deal numa etapa que já deixou de ser
        // válida.
        const targetStageFresh = await tx.pipelineStage.findFirst({
          where: { id: stageId, active: true, pipeline: { tenantId, space } },
        });
        if (!targetStageFresh) {
          throw new ConflictError(
            "A etapa de destino não está mais disponível — recarregue e tente novamente.",
          );
        }
        // Reafirma os bloqueios de WON/LOST com a categoria FRESCA da
        // etapa alvo — mesmo espírito dos guards pré-lock acima, mas
        // contra o dado que realmente vai ser gravado. `fresh.stage` já
        // não pode ser WON/LOST aqui (rejeitado acima), então isto cobre
        // só a ENTRADA.
        if (targetStageFresh.category === "WON") {
          throw new BadRequestError(
            "Não é possível mover um negócio para Ganho diretamente — isso acontece automaticamente depois da confirmação do pagamento.",
          );
        }
        if (targetStageFresh.category === "LOST") {
          throw new BadRequestError(
            'Use a ação "Marcar como perdido" e informe o motivo.',
          );
        }

        // PR 8 (item 8-D): saber se o Deal está SAINDO de "renegociacao"
        // — nunca resolvido por categoria (`stage`), que Negociação e
        // Renegociação compartilham — sempre pela slug FRESCA da etapa
        // atual, nunca a lida antes do lock. `actualStageTransition` já
        // garante `stageId !== fresh.stageId`.
        const freshCurrentStage = fresh.stageId
          ? await tx.pipelineStage.findFirst({
              where: { id: fresh.stageId },
              select: { slug: true },
            })
          : null;
        const leavesRenegotiation = freshCurrentStage?.slug === "renegociacao";

        // Ciclo de vida (PR 4A): etapas de teste/pagamento só o servidor move.
        await assertManualStageChangeAllowed(tx, {
          from: { slug: freshCurrentStage?.slug, pipelineId: fresh.pipelineId },
          to: {
            slug: targetStageFresh.slug,
            pipelineId: targetStageFresh.pipelineId,
          },
        });

        await tx.deal.update({
          where: { id },
          data: {
            stageId: targetStageFresh.id,
            pipelineId: targetStageFresh.pipelineId,
            stage: targetStageFresh.category,
            ...wonLostAtPatch(fresh.stage, targetStageFresh.category),
            ...(leavesRenegotiation ? { proposalRecoveryDeadline: null } : {}),
          },
        });

        await Promise.all(
          ordered.map((dealId, i) =>
            tx.deal.update({ where: { id: dealId }, data: { position: i } }),
          ),
        );

        return {
          stageChanged: true as const,
          fromStageId: fresh.stageId,
          fromCategory: fresh.stage,
          // Alarga de volta pro tipo completo: os guards WON/LOST acima
          // já rejeitaram esses dois valores nesta categoria fresca, mas
          // o retorno precisa continuar tipado como `DealStage` completo
          // (nunca a versão estreitada só pra este branch) — mesmo
          // espírito de sempre tratar WON/LOST como alcançáveis em
          // princípio nas checagens pós-transação, por simetria com o
          // resto da função.
          toCategory: targetStageFresh.category as DealStage,
        };
      }

      await Promise.all(
        ordered.map((dealId, i) =>
          tx.deal.update({ where: { id: dealId }, data: { position: i } }),
        ),
      );
      return { stageChanged: false as const };
    },
    { timeout: 15_000 },
  );

  if (outcome.stageChanged) {
    await logCommercialEvent({
      tenantId,
      space,
      type: "deal.stage_changed",
      message: `Etapa alterada para "${targetStage.name}" (arrastar no Kanban).`,
      dealId: id,
      userId,
      metadata: { from: outcome.fromStageId, to: stageId },
    });
  }
  if (
    outcome.stageChanged &&
    (outcome.toCategory === "WON" || outcome.toCategory === "LOST")
  ) {
    await cancelProposalFollowUps({
      dealId: id,
      reason:
        outcome.toCategory === "LOST" ? "negócio perdido" : "negócio ganho",
    });
  }
  if (
    outcome.stageChanged &&
    outcome.fromCategory !== outcome.toCategory &&
    (outcome.toCategory === "WON" || outcome.toCategory === "LOST")
  ) {
    await notifyDealAutomation(
      space,
      outcome.toCategory === "LOST"
        ? DEAL_LOST_AUTOMATION_TYPE
        : DEAL_WON_AUTOMATION_TYPE,
      {
        id: moved.id,
        title: moved.title,
        clientName: moved.client?.companyName,
      },
    );
  }
}

/** Posição no fim da coluna alvo — estas transições nunca inserem no meio
 *  (não há "onde o usuário soltou o card"), sempre vão pro fim. */
async function endOfColumnPosition(
  tx: Prisma.TransactionClient,
  stageId: string,
): Promise<number> {
  return tx.deal.count({ where: { stageId, deletedAt: null } });
}

export interface ConcludeStageTransitionResult {
  /** `false` quando uma chamada concorrente já tinha completado a mesma
   *  transição — no-op seguro, sem duplicar efeito (§7/§10). */
  moved: boolean;
  fromStageId: string;
  toStageId: string;
}

/**
 * Ação server-controlled "Concluir Diagnóstico" (PR 5, §7): move o negócio
 * de `diagnostico` pra `qualificacao` — só se o Diagnóstico comercial
 * estiver 11/11. Nunca por `stageId` cru vindo do client: resolve os dois
 * slugs aqui dentro, SEMPRE dentro da própria pipeline do Deal (revisão de
 * PR: `createPipeline` semeia os mesmos slugs em qualquer pipeline nova —
 * um espaço com 2+ pipelines ativas faria uma busca sem esse escopo achar
 * mais de um match e falhar fechado por ambiguidade, mesmo com o Deal
 * claramente numa delas). Lock + releitura: o estado usado na validação e
 * na escrita é sempre o relido SOB o lock, nunca um snapshot anterior.
 */
export async function concludeDiagnosis(
  dealId: string,
  userId?: string,
): Promise<ConcludeStageTransitionResult> {
  const space = await getActiveSpaceId();
  const tenantId = await getCurrentTenantId();

  const initial = await prisma.deal.findFirst({
    where: { id: dealId, tenantId, space, deletedAt: null },
    select: { pipelineId: true },
  });
  if (!initial || !initial.pipelineId) {
    throw new NotFoundError("Negócio não encontrado");
  }

  // Origem (revisão final #257): resolvida SEM exigir `active` — o Deal já
  // está lá, só precisamos identificar a etapa pra comparar com
  // `Deal.stageId`; se um admin desativou "Diagnóstico" depois que Deals já
  // estavam nela, eles ainda precisam conseguir avançar. O destino exige
  // `active` (default) — nunca aterrissa um Deal numa etapa desativada.
  const diagnosticoStage = await findUniqueActiveStageBySlug(
    tenantId,
    space,
    "diagnostico",
    initial.pipelineId,
    { requireActiveStage: false },
  );
  const qualificacaoStage = await findUniqueActiveStageBySlug(
    tenantId,
    space,
    "qualificacao",
    initial.pipelineId,
  );
  if (!diagnosticoStage || !qualificacaoStage) {
    throw new NotFoundError(
      "Etapas de Diagnóstico/Qualificação não encontradas na pipeline deste negócio.",
    );
  }

  const outcome = await prisma.$transaction(
    async (tx) => {
      await acquireStageTransitionLock(tx, tenantId, space, dealId);

      const fresh = await tx.deal.findFirst({
        where: { id: dealId, tenantId, space, deletedAt: null },
      });
      if (!fresh) throw new NotFoundError("Negócio não encontrado");

      // Idempotente: outra chamada concorrente já completou esta mesma
      // transição — não é erro, não duplica nada (§7).
      if (fresh.stageId === qualificacaoStage.id) {
        return {
          moved: false as const,
          fromStageId: diagnosticoStage.id,
          toStageId: qualificacaoStage.id,
        };
      }
      if (fresh.stageId !== diagnosticoStage.id) {
        throw new BadRequestError(
          "Este negócio não está na etapa Diagnóstico — a ação não se aplica ao estado atual.",
        );
      }

      await assertCanEnterStage("qualificacao", fresh, tenantId, space);

      const position = await endOfColumnPosition(tx, qualificacaoStage.id);
      await tx.deal.update({
        where: { id: dealId },
        data: {
          stageId: qualificacaoStage.id,
          pipelineId: qualificacaoStage.pipelineId,
          stage: qualificacaoStage.category,
          position,
        },
      });

      return {
        moved: true as const,
        fromStageId: diagnosticoStage.id,
        toStageId: qualificacaoStage.id,
      };
    },
    { timeout: 15_000 },
  );

  if (outcome.moved) {
    await logCommercialEvent({
      tenantId,
      space,
      type: "deal.stage_changed",
      message: 'Etapa alterada para "Qualificação" (Diagnóstico concluído).',
      dealId,
      userId,
      metadata: { from: outcome.fromStageId, to: outcome.toStageId },
    });
  }
  return outcome;
}

/**
 * Ação server-controlled "Concluir Qualificação" (PR 5, §8): move o negócio
 * de `qualificacao` pra `negociacao` — só se o Client vinculado estiver
 * qualificado (`computeClientQualification`). Mesmo cuidado de
 * `concludeDiagnosis`: slugs resolvidos aqui (sempre escopados à própria
 * pipeline do Deal — ver comentário lá), nunca `stageId` cru; lock +
 * releitura; nunca `stage: "NEGOTIATION"`.
 */
export async function concludeQualification(
  dealId: string,
  userId?: string,
): Promise<ConcludeStageTransitionResult> {
  const space = await getActiveSpaceId();
  const tenantId = await getCurrentTenantId();

  const initial = await prisma.deal.findFirst({
    where: { id: dealId, tenantId, space, deletedAt: null },
    select: { pipelineId: true },
  });
  if (!initial || !initial.pipelineId) {
    throw new NotFoundError("Negócio não encontrado");
  }

  // Mesmo raciocínio de `concludeDiagnosis`: origem sem exigir `active`,
  // destino exige (default).
  const qualificacaoStage = await findUniqueActiveStageBySlug(
    tenantId,
    space,
    "qualificacao",
    initial.pipelineId,
    { requireActiveStage: false },
  );
  const negociacaoStage = await findUniqueActiveStageBySlug(
    tenantId,
    space,
    "negociacao",
    initial.pipelineId,
  );
  if (!qualificacaoStage || !negociacaoStage) {
    throw new NotFoundError(
      "Etapas de Qualificação/Negociação não encontradas na pipeline deste negócio.",
    );
  }

  const outcome = await prisma.$transaction(
    async (tx) => {
      await acquireStageTransitionLock(tx, tenantId, space, dealId);

      const fresh = await tx.deal.findFirst({
        where: { id: dealId, tenantId, space, deletedAt: null },
      });
      if (!fresh) throw new NotFoundError("Negócio não encontrado");

      if (fresh.stageId === negociacaoStage.id) {
        return {
          moved: false as const,
          fromStageId: qualificacaoStage.id,
          toStageId: negociacaoStage.id,
          clientId: fresh.clientId,
        };
      }
      if (fresh.stageId !== qualificacaoStage.id) {
        throw new BadRequestError(
          "Este negócio não está na etapa Qualificação — a ação não se aplica ao estado atual.",
        );
      }

      const client = fresh.clientId
        ? await tx.client.findFirst({
            where: { id: fresh.clientId, tenantId, space, deletedAt: null },
            select: {
              personType: true,
              cpfCnpj: true,
              companyName: true,
              email: true,
              whatsapp: true,
              contactName: true,
            },
          })
        : null;
      await assertCanEnterStage("negociacao", fresh, tenantId, space, client);

      const position = await endOfColumnPosition(tx, negociacaoStage.id);
      await tx.deal.update({
        where: { id: dealId },
        data: {
          stageId: negociacaoStage.id,
          pipelineId: negociacaoStage.pipelineId,
          stage: negociacaoStage.category,
          position,
        },
      });

      return {
        moved: true as const,
        fromStageId: qualificacaoStage.id,
        toStageId: negociacaoStage.id,
        clientId: fresh.clientId,
      };
    },
    { timeout: 15_000 },
  );

  if (outcome.moved) {
    await logCommercialEvent({
      tenantId,
      space,
      type: "deal.stage_changed",
      message: 'Etapa alterada para "Negociação" (Qualificação concluída).',
      dealId,
      userId,
      metadata: { from: outcome.fromStageId, to: outcome.toStageId },
    });
    await logCommercialEvent({
      tenantId,
      space,
      type: "deal.qualification_completed",
      message: "Qualificação comercial concluída.",
      dealId,
      userId,
      metadata: { clientId: outcome.clientId },
    });
  }
  return outcome;
}

/**
 * PR 6 (§11/§12): slugs de origem elegíveis pra avançar automaticamente pra
 * "Proposta Enviada" quando uma Proposal do Deal é enviada — resolvido pelo
 * SLUG REAL da etapa atual do Deal (nunca por categoria: Negociação e
 * Renegociação compartilham `NEGOTIATION`, e só Negociação pode avançar).
 * Slugs exatamente como semeados em `PROSPECTION_STAGE_SEED` — nunca
 * inventados.
 */
const ADVANCE_TO_PROPOSAL_SENT_SOURCE_SLUGS = new Set([
  "novo_lead",
  "abordagem",
  "diagnostico",
  "qualificacao",
  "negociacao",
  // PR 8 (item 8-C): uma Proposal nova enviada a partir da Renegociação
  // também avança pra Proposta Enviada, igual já acontecia a partir de
  // Negociação — e o próprio `tx.deal.update` abaixo zera
  // `proposalRecoveryDeadline` nesta mesma escrita, encerrando a janela de
  // recuperação (a proposta foi enviada de verdade, não é mais preciso
  // "cobrar" retorno automático).
  "renegociacao",
]);

/**
 * Avança o Deal pra "Proposta Enviada" quando UMA de suas Proposals é
 * enviada (PR 6, §11) — só quando:
 * - a etapa ATUAL do Deal (resolvida pelo `stageId` real → `PipelineStage.
 *   slug`, nunca por categoria/`order`) está na allowlist acima;
 * - a proposta enviada é a canônica/atual do Deal
 *   (`deriveCanonicalProposal` — enviar uma alternativa não-primary nunca
 *   move o Deal);
 * - o pipeline do Deal TEM a etapa `proposta_enviada` (senão, no-op — nem
 *   todo pipeline tem esse conceito, ex.: Aquisição Digital).
 * Nunca lança pra casos esperados (etapa desconhecida/não elegível, sem a
 * etapa alvo, proposta não-canônica, Deal já lá) — sempre `{moved: false}`;
 * quem chama (`sendProposal`/`markSentByShareToken`) trata isso como
 * efeito colateral secundário que nunca pode derrubar o envio já
 * concluído. Mesmo idioma de lock+releitura+idempotência de
 * `concludeDiagnosis`.
 *
 * Revisão final #260 (blocker 1): TUDO que depende do pipeline do Deal —
 * a validação da etapa ATUAL e a resolução do alvo `proposta_enviada` — é
 * feito DENTRO da transação, DEPOIS do advisory lock, sempre a partir do
 * `pipelineId` da releitura fresca (`fresh.pipelineId`). Antes, a etapa
 * alvo era resolvida a partir de uma leitura do Deal ANTES do lock — se o
 * Deal trocasse de pipeline entre essa leitura e o lock ser adquirido, a
 * função podia aterrissar o Deal na "Proposta Enviada" do pipeline ERRADO
 * (o antigo, não o atual). Sem leitura pré-lock nenhuma: a única leitura
 * de `Deal` é a `fresh` sob o lock.
 */
export async function advanceDealOnProposalSent(
  dealId: string,
  tenantId: string,
  space: string,
  proposalId: string,
): Promise<{ moved: boolean }> {
  const outcome = await prisma.$transaction(
    async (tx) => {
      await acquireStageTransitionLock(tx, tenantId, space, dealId);

      const fresh = await tx.deal.findFirst({
        where: { id: dealId, tenantId, space, deletedAt: null },
      });
      if (!fresh || !fresh.pipelineId || !fresh.stageId) {
        return { moved: false as const };
      }

      // Etapa ATUAL: precisa pertencer ao `fresh.pipelineId` (nunca a um
      // pipeline diferente) — fail-closed se o `stageId` gravado no Deal
      // não bater com o pipeline gravado nele (inconsistência de dado).
      // Pode estar INATIVA (só precisa ser identificada, nunca aceitar
      // Deal novo) — mesmo raciocínio de `concludeDiagnosis`.
      const currentStage = await tx.pipelineStage.findFirst({
        where: {
          id: fresh.stageId,
          pipelineId: fresh.pipelineId,
          pipeline: { tenantId, space },
        },
        select: { slug: true },
      });
      if (
        !currentStage ||
        !ADVANCE_TO_PROPOSAL_SENT_SOURCE_SLUGS.has(currentStage.slug)
      ) {
        return { moved: false as const }; // etapa não elegível/desconhecida/de outro pipeline — nunca regride
      }

      // Alvo resolvido SOB o mesmo lock, com `tx` e `fresh.pipelineId` —
      // nunca um valor calculado antes da releitura.
      const targetStage = await findUniqueActiveStageBySlug(
        tenantId,
        space,
        "proposta_enviada",
        fresh.pipelineId,
        undefined,
        tx,
      );
      if (!targetStage) return { moved: false as const }; // pipeline sem a etapa — no-op
      if (fresh.stageId === targetStage.id) return { moved: false as const }; // já lá, idempotente

      const proposals = await tx.proposal.findMany({
        where: { dealId, tenantId, space, deletedAt: null },
        select: { id: true, status: true, isCurrent: true },
      });
      const canonical = deriveCanonicalProposal(proposals).proposal;
      if (!canonical || canonical.id !== proposalId) {
        return { moved: false as const }; // não é a Proposal canônica/atual — nunca move por uma alternativa
      }

      const position = await endOfColumnPosition(tx, targetStage.id);
      await tx.deal.update({
        where: { id: dealId },
        data: {
          stageId: targetStage.id,
          pipelineId: targetStage.pipelineId,
          stage: targetStage.category,
          position,
          // PR 8 (item 8-C): sempre zera — inofensivo quando já era `null`
          // (o caso comum, vindo de fora da Renegociação), e é exatamente o
          // "sair da janela de recuperação" quando vem de lá.
          proposalRecoveryDeadline: null,
        },
      });
      return {
        moved: true as const,
        fromStageId: fresh.stageId,
        toStageId: targetStage.id,
      };
    },
    { timeout: 15_000 },
  );

  if (outcome.moved) {
    await logCommercialEvent({
      tenantId,
      space,
      type: "deal.stage_changed",
      message: 'Etapa alterada para "Proposta Enviada" (proposta enviada).',
      dealId,
      metadata: { from: outcome.fromStageId, to: outcome.toStageId },
    });
  }
  return { moved: outcome.moved };
}

/**
 * Move o negócio pra "Renegociação" (PR 8, itens 2/3/4) — dois usos:
 * - Automático (`armRecoveryDeadline: true`, `requireCanonicalProposal:
 *   true`): chamado pela expiração de Proposal (`expireProposalById`,
 *   `propostas/repository.ts`). Só move se a Proposal expirada for
 *   REALMENTE a canônica/atual do Deal (`deriveCanonicalProposal`, mesmo
 *   idioma de `advanceDealOnProposalSent`) — uma alternativa antiga
 *   expirando nunca mexe no Deal. Arma `proposalRecoveryDeadline` (+7 dias).
 * - Manual (`armRecoveryDeadline: false`, `requireCanonicalProposal:
 *   false`): ação explícita "Renegociar" numa Proposal REJECTED específica
 *   (validação de que é REJECTED fica em `propostas/repository.ts`, que
 *   também resolve o `dealId`) — o operador já escolheu conscientemente
 *   aquela proposta, então não se exige que seja a canônica; e como é uma
 *   decisão humana deliberada de tentar de novo, NÃO arma o contador
 *   automático de 7 dias (item 2: "proposalRecoveryDeadline permanece
 *   null").
 *
 * Cria também 1 Task de follow-up (`type: FOLLOW_UP`) na MESMA transação —
 * "criar Task FOLLOW_UP exatamente uma vez" fica garantido pelo lock: se
 * o Deal já estiver em `renegociacao` (idempotente — outra chamada
 * concorrente já venceu), não faz nada. Mesmo esqueleto de lock+releitura+
 * resolução por slug de `advanceDealOnProposalSent`: nunca aceita
 * `stageId` de fora, nunca busca slug globalmente, sempre dentro do
 * `fresh.pipelineId`, nunca regride WON/LOST.
 */
export interface MoveDealToRenegotiationOptions {
  proposalId: string;
  proposalTitle: string;
  armRecoveryDeadline: boolean;
  requireCanonicalProposal: boolean;
  /** Hotfix final PR 8 (item 1): caminho manual "Renegociar" — revalida
   *  SOB O LOCK que `proposalId` ainda está REJECTED, ainda é a
   *  `isCurrent` do Deal, e que não há mais de uma Proposal `isCurrent`
   *  pro mesmo Deal (inconsistência de dado). Nunca confia só na checagem
   *  pré-lock de `renegotiateRejectedProposal` (pode ter ficado
   *  desatualizada entre a leitura e o lock ser adquirido) — mutuamente
   *  exclusivo com `requireCanonicalProposal` na prática (automático usa
   *  um, manual usa o outro). */
  requireRejectedAndCurrent?: boolean;
  userId?: string;
}

export async function moveDealToRenegotiation(
  dealId: string,
  tenantId: string,
  space: string,
  options: MoveDealToRenegotiationOptions,
): Promise<{ moved: boolean }> {
  const outcome = await prisma.$transaction(
    async (tx) => {
      await acquireStageTransitionLock(tx, tenantId, space, dealId);

      const fresh = await tx.deal.findFirst({
        where: { id: dealId, tenantId, space, deletedAt: null },
      });
      if (!fresh || !fresh.pipelineId || !fresh.stageId) {
        return { moved: false as const };
      }
      if (fresh.stage === "WON" || fresh.stage === "LOST") {
        return { moved: false as const }; // nunca regride um terminal
      }

      const currentStage = await tx.pipelineStage.findFirst({
        where: {
          id: fresh.stageId,
          pipelineId: fresh.pipelineId,
          pipeline: { tenantId, space },
        },
        select: { slug: true },
      });
      if (!currentStage) return { moved: false as const }; // inconsistente — fail closed
      if (currentStage.slug === "renegociacao") {
        return { moved: false as const }; // já lá — idempotente, nunca duplica a Task
      }

      if (options.requireCanonicalProposal) {
        const siblings = await tx.proposal.findMany({
          where: { dealId, tenantId, space, deletedAt: null },
          select: { id: true, status: true, isCurrent: true },
        });
        // `options.proposalId` já foi transicionado pro status terminal
        // (EXPIRED) por quem chamou, ANTES desta transação — de propósito
        // (efeito colateral pós-commit, nunca aninhado na mesma transação
        // do claim de expiração, pra nunca segurar o lock da Proposal e o
        // lock do Deal ao mesmo tempo). `deriveCanonicalProposal`
        // desqualifica qualquer status terminal de propósito (nunca podia
        // achar uma canônica já encerrada) — sem restaurar o status de
        // ANTES da transição aqui, NENHUMA expiração jamais passaria neste
        // check. Substitui só o registro do próprio alvo pelo status que
        // ele tinha no instante em que estava expirando (sempre SENT ou
        // VIEWED — os únicos dois de onde `expireProposalById` expira) —
        // os demais irmãos entram com o status REAL/atual deles.
        const asOfExpiration = siblings.map((s) =>
          s.id === options.proposalId ? { ...s, status: "SENT" as const } : s,
        );
        const canonical = deriveCanonicalProposal(asOfExpiration).proposal;
        if (!canonical || canonical.id !== options.proposalId) {
          return { moved: false as const }; // não era a canônica — nunca move por uma alternativa
        }
      }

      if (options.requireRejectedAndCurrent) {
        const siblings = await tx.proposal.findMany({
          where: { dealId, tenantId, space, deletedAt: null },
          select: { id: true, status: true, isCurrent: true },
        });
        const current = siblings.filter((s) => s.isCurrent);
        // Mais de uma `isCurrent` pro mesmo Deal é inconsistência de dado
        // (nunca deveria acontecer — `setCurrentProposal` garante no
        // máximo uma) — falha fechado em vez de confiar em qual delas.
        if (current.length !== 1) return { moved: false as const };
        const target = current[0];
        if (target.id !== options.proposalId || target.status !== "REJECTED") {
          return { moved: false as const }; // não é mais a REJECTED atual — nunca move por uma desatualizada
        }
      }

      const targetStage = await findUniqueActiveStageBySlug(
        tenantId,
        space,
        "renegociacao",
        fresh.pipelineId,
        undefined,
        tx,
      );
      if (!targetStage) return { moved: false as const }; // pipeline sem a etapa/inativa — fail closed

      const position = await endOfColumnPosition(tx, targetStage.id);
      await tx.deal.update({
        where: { id: dealId },
        data: {
          stageId: targetStage.id,
          pipelineId: targetStage.pipelineId,
          stage: targetStage.category,
          position,
          proposalRecoveryDeadline: options.armRecoveryDeadline
            ? new Date(Date.now() + RECOVERY_WINDOW_MS)
            : null,
        },
      });

      await tx.task.create({
        data: {
          tenantId,
          space,
          title: `Renegociar proposta "${options.proposalTitle}"`,
          description: "Follow-up comercial: negócio movido para renegociação.",
          dealId,
          proposalId: options.proposalId,
          type: "FOLLOW_UP",
          status: "TODO",
          priority: "HIGH",
          dueDate: new Date(),
          nextAction: "Retomar contato para renegociar a proposta",
          nextActionAt: new Date(),
          createdById: options.userId ?? null,
          // PR12: pré-venda (dealId+proposalId, sem clientId de propósito)
          // — nunca operacional, mesmo carregando `proposalId`.
          workContext: "COMMERCIAL",
        },
      });

      return {
        moved: true as const,
        fromStageId: fresh.stageId,
        toStageId: targetStage.id,
      };
    },
    { timeout: 15_000 },
  );

  if (outcome.moved) {
    await logCommercialEvent({
      tenantId,
      space,
      type: "deal.stage_changed",
      message: 'Etapa alterada para "Renegociação".',
      dealId,
      metadata: { from: outcome.fromStageId, to: outcome.toStageId },
    });
  }
  return { moved: outcome.moved };
}

/** Motivo textual fixo do LOST automático (PR 8, item 7) — nunca depende
 *  do catálogo configurável: é o sistema decidindo, não um humano
 *  escolhendo um item, então não faz sentido exigir um item pré-cadastrado
 *  (`lossReasonId` fica `null` neste caso). */
const AUTOMATIC_LOST_REASON_TEXT = "Proposta expirada / sem retorno";

interface ApplyDealLostOptions {
  /** `null` = motivo automático (texto fixo, sem catálogo). */
  lossReasonId: string | null;
  lossReasonText: string;
  userId?: string;
  /** Sweep automático: exige que o Deal ainda esteja em `renegociacao` com
   *  o prazo REALMENTE vencido na releitura sob lock (pode ter mudado
   *  entre a seleção do sweep e o lock — recuperação concorrente, saída
   *  manual da etapa). Ação manual: não exige nada além de não ser
   *  WON/LOST. */
  requireOverdueRecoveryWindow: boolean;
}

/**
 * Implementação compartilhada da transição pra "Perdido" (PR 8, item 6/7)
 * — usada tanto pela ação manual (`markDealLostWithReason`) quanto pelo
 * sweep automático dos 7 dias (`expireOverdueRecoveryDeals`). Mesmo
 * esqueleto de lock+releitura+resolução por slug+claim condicional já
 * usado no resto deste arquivo. Nunca regride WON/LOST. Devolve `null`
 * quando nada mudou (perdeu a corrida, etapa "perdido" ausente/inativa,
 * ou — no caso automático — a janela não está mais realmente vencida).
 */
async function applyDealLostTransition(
  dealId: string,
  tenantId: string,
  space: string,
  options: ApplyDealLostOptions,
): Promise<DealDTO | null> {
  const outcome = await prisma.$transaction(
    async (tx) => {
      await acquireStageTransitionLock(tx, tenantId, space, dealId);

      const fresh = await tx.deal.findFirst({
        where: { id: dealId, tenantId, space, deletedAt: null },
      });
      if (!fresh || !fresh.pipelineId || !fresh.stageId) {
        return { changed: false as const };
      }
      if (fresh.stage === "WON" || fresh.stage === "LOST") {
        return { changed: false as const }; // nunca regride um terminal
      }

      if (options.requireOverdueRecoveryWindow) {
        if (
          !fresh.proposalRecoveryDeadline ||
          fresh.proposalRecoveryDeadline.getTime() > Date.now()
        ) {
          return { changed: false as const }; // recuperou (ou nunca venceu) entre a seleção do sweep e o lock
        }
        const currentStage = await tx.pipelineStage.findFirst({
          where: {
            id: fresh.stageId,
            pipelineId: fresh.pipelineId,
            pipeline: { tenantId, space },
          },
          select: { slug: true },
        });
        if (!currentStage || currentStage.slug !== "renegociacao") {
          // Defesa em profundidade: um `proposalRecoveryDeadline` não-nulo
          // fora de "renegociacao" seria um dado órfão/inconsistente —
          // nunca perde um negócio por causa disso, fail closed.
          return { changed: false as const };
        }
      }

      const targetStage = await findUniqueActiveStageBySlug(
        tenantId,
        space,
        "perdido",
        fresh.pipelineId,
        undefined,
        tx,
      );
      if (!targetStage) return { changed: false as const }; // fail closed

      const claim = await tx.deal.updateMany({
        where: { id: dealId, tenantId, space, stageId: fresh.stageId },
        data: {
          stageId: targetStage.id,
          pipelineId: targetStage.pipelineId,
          stage: targetStage.category,
          position: await endOfColumnPosition(tx, targetStage.id),
          lostAt: new Date(),
          lossReasonId: options.lossReasonId,
          lossReason: options.lossReasonText,
          proposalRecoveryDeadline: null,
        },
      });
      if (claim.count !== 1) return { changed: false as const };

      const updated = await tx.deal.findUniqueOrThrow({
        where: { id: dealId },
        include: dealInclude,
      });
      return {
        changed: true as const,
        dto: toDealDTO(updated),
        fromStageId: fresh.stageId,
        toStageId: targetStage.id,
      };
    },
    { timeout: 15_000 },
  );

  if (!outcome.changed) return null;

  await cancelProposalFollowUps({
    dealId,
    reason: "negócio perdido",
    userId: options.userId,
  });
  await notifyDealAutomation(
    space as SpaceId,
    DEAL_LOST_AUTOMATION_TYPE,
    outcome.dto,
  );
  await logCommercialEvent({
    tenantId,
    space,
    type: "deal.stage_changed",
    message: `Etapa alterada para "Perdido" (motivo: ${options.lossReasonText}).`,
    dealId,
    userId: options.userId,
    metadata: {
      from: outcome.fromStageId,
      to: outcome.toStageId,
      lossReasonId: options.lossReasonId,
    },
  });
  const [dto] = await attachCatalogNames([outcome.dto]);
  return dto;
}

/**
 * Ação dedicada "Marcar como perdido" (PR 8, item 6) — única forma de
 * gravar LOST no sistema agora (`updateDeal`/`moveDeal` bloqueiam a
 * entrada, ver `entersLost`). Exige `lossReasonId` válido, ativo, do
 * catálogo (`kind: LOSS_REASON`) do MESMO tenant/space — nunca aceita
 * texto livre nem um item de outro espaço/tenant/inativo.
 */
export async function markDealLostWithReason(
  dealId: string,
  tenantId: string,
  space: string,
  lossReasonId: string,
  userId?: string,
): Promise<DealDTO> {
  const catalogItem = await prisma.crmCatalogItem.findFirst({
    where: {
      id: lossReasonId,
      tenantId,
      space,
      kind: "LOSS_REASON",
      active: true,
    },
    select: { id: true, name: true },
  });
  if (!catalogItem) {
    throw new BadRequestError(
      "Motivo de perda inválido, inativo ou de outro espaço.",
    );
  }

  const result = await applyDealLostTransition(dealId, tenantId, space, {
    lossReasonId: catalogItem.id,
    lossReasonText: catalogItem.name,
    userId,
    requireOverdueRecoveryWindow: false,
  });
  if (result) return result;

  // Não mudou nada — relê pra devolver o erro certo (não encontrado, já
  // WON, já LOST idempotente, ou perdeu uma corrida concorrente).
  const current = await getDeal(dealId, space as SpaceId);
  if (!current) throw new NotFoundError("Negócio não encontrado.");
  if (current.stage === "WON") {
    throw new BadRequestError(
      "Negócio já ganho não pode ser marcado como perdido.",
    );
  }
  if (current.stage === "LOST") return current; // idempotente
  throw new BadRequestError(
    'Não foi possível marcar como perdido — etapa "Perdido" ausente/inativa neste pipeline, ou o negócio foi alterado por outra requisição. Recarregue e tente novamente.',
  );
}

/** Sweep automático dos 7 dias (PR 8, item 7) — worker de UM Deal, chamado
 *  em loop por `expireOverdueRecoveryDeals`. */
async function markDealLostAutomatically(
  dealId: string,
  tenantId: string,
  space: string,
): Promise<boolean> {
  const result = await applyDealLostTransition(dealId, tenantId, space, {
    lossReasonId: null,
    lossReasonText: AUTOMATIC_LOST_REASON_TEXT,
    requireOverdueRecoveryWindow: true,
  });
  return result !== null;
}

export interface ExpireOverdueRecoveryDealsResult {
  movedToLost: number;
  errors: string[];
}

/**
 * Sweep do cron (PR 8, item 7/11) — chamado por `runExpirationSweep`
 * (`comercial/expiracao.ts`, `/api/cron/comercial-expiracao`). Candidatos:
 * qualquer Deal ativo (nunca WON/LOST) com `proposalRecoveryDeadline`
 * vencido — o filtro aqui é deliberadamente amplo (não junta com
 * `PipelineStage` pra confirmar o slug "renegociacao": ver
 * `applyDealLostTransition`, que faz essa checagem final, fail-closed, SOB
 * o lock — um `proposalRecoveryDeadline` órfão/vencido fora de
 * "renegociacao" nunca perde um negócio por engano, só é ignorado). Sem
 * `tenantId` implícito (não roda com sessão) — quem chama informa.
 */
export async function expireOverdueRecoveryDeals(
  tenantId: string,
  now: Date = new Date(),
): Promise<ExpireOverdueRecoveryDealsResult> {
  const candidates = await prisma.deal.findMany({
    where: {
      tenantId,
      deletedAt: null,
      proposalRecoveryDeadline: { not: null, lte: now },
      stage: { notIn: ["WON", "LOST"] },
    },
    select: { id: true, space: true },
  });

  let movedToLost = 0;
  const errors: string[] = [];
  for (const candidate of candidates) {
    try {
      const moved = await markDealLostAutomatically(
        candidate.id,
        tenantId,
        candidate.space,
      );
      if (moved) movedToLost++;
    } catch (err) {
      errors.push(`negócio ${candidate.id}: ${(err as Error).message}`);
    }
  }
  return { movedToLost, errors };
}

/**
 * Kickoff (PR11): efeito pós-ativação do Deal Ganho, best-effort — nunca
 * desfaz a transição WON já commitada se falhar. `proposalId` vem do
 * ÚNICO chamador real de `markDealWon` hoje
 * (`advanceDealAfterInitialChargeSettled`, que já tem o `proposalId` em
 * mãos) — sem ele, não há origem estruturada pra ancorar a idempotência
 * (§3 da auditoria PR11), então o Kickoff simplesmente não é disparado
 * (nunca um erro: só não há o que fazer sem uma origem).
 */
async function ensureKickoffTaskAfterWon(
  deal: {
    id: string;
    tenantId: string;
    space: string;
    clientId: string | null;
  },
  proposalId: string | undefined,
): Promise<void> {
  if (!deal.clientId || !proposalId) return;
  try {
    await ensureKickoffTask({
      tenantId: deal.tenantId,
      space: deal.space as SpaceId,
      clientId: deal.clientId,
      dealId: deal.id,
      origin: { kind: "proposal", proposalId },
    });
  } catch (err) {
    try {
      await logCritical({
        scope: "crm",
        action: "kickoff-task",
        error: err,
        message: `Deal ${deal.id} ganho e cliente ativado, mas a criação da Task de Kickoff falhou.`,
        tenantId: deal.tenantId,
        space: deal.space,
        metadata: { clientId: deal.clientId, dealId: deal.id, proposalId },
      });
    } catch {
      // logCritical nunca pode propagar — o Deal já ganhou, o cliente já ativou.
    }
  }
}

/** Boas-vindas após 1ª ativação via Deal WON — best-effort, nunca desfaz WON/ACTIVE. */
async function ensureWelcomeAfterClientActivated(
  deal: {
    id: string;
    tenantId: string;
    space: string;
    clientId: string | null;
  },
  proposalId: string | undefined,
): Promise<void> {
  if (!deal.clientId) return;
  await ensureClientWelcomeEmail({
    tenantId: deal.tenantId,
    space: deal.space,
    clientId: deal.clientId,
    dealId: deal.id,
    proposalId,
  });
}

/**
 * Move o negócio pra etapa "Ganho" (categoria WON) do pipeline atual, ao
 * final da coluna — mesmo cuidado do `moveDeal`, mas derivando o espaço do
 * próprio negócio (não do cookie da requisição), pra poder rodar também no
 * aceite público da proposta (sem sessão). No-op se já estiver numa etapa WON.
 *
 * `proposalId` (PR11, opcional): repassado pelo chamador que já tem a
 * Proposal em mãos (`advanceDealAfterInitialChargeSettled`) — usado
 * somente pra disparar o Kickoff se esta chamada realmente ativar o
 * Client; nunca afeta a regra de negócio que decide WON.
 */
export async function markDealWon(
  dealId: string,
  userId?: string,
  proposalId?: string,
): Promise<void> {
  const deal = await prisma.deal.findFirst({
    where: { id: dealId, deletedAt: null },
    include: { pipelineStage: true, client: { select: { companyName: true } } },
  });
  if (!deal || deal.stage === "WON") return;

  // Resolve o pipeline do negócio (ou o padrão do espaço, se ele nunca teve um).
  const pipeline = deal.pipelineId
    ? await getPipeline(deal.tenantId, deal.space, deal.pipelineId)
    : await getDefaultPipeline(deal.tenantId, deal.space);
  const wonStage =
    pipeline?.stages.find((s) => s.category === "WON") ??
    (await prisma.pipelineStage.findFirst({
      where: {
        pipeline: { tenantId: deal.tenantId, space: deal.space },
        category: "WON",
      },
    }));
  if (!wonStage) {
    // Sem etapa "Ganho" configurada em nenhum pipeline do espaço — não há pra
    // onde mover; só marca o campo legado (mantém o resto do fluxo comercial vivo).
    //
    // updateMany condicional (não update) em vez de confiar só no `findFirst`
    // acima: duas chamadas quase simultâneas (ex.: duas invoices iniciais de
    // uma proposta híbrida pagas quase ao mesmo tempo, cada uma disparando
    // advanceDealAfterInitialChargeSettled) podem ambas ler stage!=="WON"
    // antes de qualquer uma escrever — o `NOT:{stage:"WON"}` faz só UMA
    // ganhar a corrida de verdade; a outra recebe count 0 e nunca duplica os
    // efeitos colaterais abaixo (log, automação). O Deal converge pro mesmo
    // estado de qualquer forma — isso evita é o duplo disparo do que não é
    // idempotente por si só (notifyDealAutomation).
    const wonResult = await applyWonTransitionSideEffects({
      tenantId: deal.tenantId,
      space: deal.space as SpaceId,
      dealId: deal.id,
      dealTitle: deal.title,
      clientId: deal.clientId,
      dealOperations: [
        prisma.deal.updateMany({
          where: { id: dealId, NOT: { stage: "WON" } },
          data: { stage: "WON", wonAt: new Date() },
        }),
      ],
      userId,
      proposalId,
    });
    const claimed = (wonResult.results[0] as Prisma.BatchPayload).count > 0;
    if (!claimed) return;
    await notifyDealAutomation(
      deal.space as SpaceId,
      DEAL_WON_AUTOMATION_TYPE,
      {
        id: deal.id,
        title: deal.title,
        clientName: deal.client?.companyName,
      },
    );
    if (wonResult.clientActivated) {
      await ensureKickoffTaskAfterWon(deal, proposalId);
      await ensureWelcomeAfterClientActivated(deal, proposalId);
    }
    return;
  }

  const wonColumn = await prisma.deal.findMany({
    where: { stageId: wonStage.id, deletedAt: null, NOT: { id: dealId } },
    orderBy: { position: "asc" },
    select: { id: true },
  });

  const ordered = [...wonColumn.map((d) => d.id), dealId];
  // updateMany condicional (mesmo motivo do bloco `!wonStage` acima) — a
  // reordenação de posição do resto da coluna pode, em tese, ainda rodar
  // redundante numa corrida rara perdida (cosmético, sem risco financeiro);
  // o que a claim realmente impede é duplicar log/automação abaixo quando
  // duas chamadas quase simultâneas disputam a mesma transição.
  const wonResult = await applyWonTransitionSideEffects({
    tenantId: deal.tenantId,
    space: deal.space as SpaceId,
    dealId: deal.id,
    dealTitle: deal.title,
    clientId: deal.clientId,
    dealOperations: [
      prisma.deal.updateMany({
        where: { id: dealId, NOT: { stage: "WON" } },
        data: {
          stage: "WON",
          stageId: wonStage.id,
          pipelineId: wonStage.pipelineId,
          wonAt: new Date(),
        },
      }),
      ...ordered.map((id, i) =>
        prisma.deal.update({ where: { id }, data: { position: i } }),
      ),
    ],
    userId,
    proposalId,
  });
  const claimed = (wonResult.results[0] as Prisma.BatchPayload).count > 0;
  if (!claimed) return;
  await logCommercialEvent({
    tenantId: deal.tenantId,
    space: deal.space,
    type: "deal.stage_changed",
    message: `Etapa alterada de "${deal.pipelineStage?.name ?? DEAL_STAGE_LABELS[deal.stage]}" para "${wonStage.name}".`,
    dealId,
    userId,
    metadata: { from: deal.stageId, to: wonStage.id },
  });
  await cancelProposalFollowUps({
    dealId,
    reason: "negócio ganho",
  });
  await notifyDealAutomation(deal.space as SpaceId, DEAL_WON_AUTOMATION_TYPE, {
    id: deal.id,
    title: deal.title,
    clientName: deal.client?.companyName,
  });
  if (wonResult.clientActivated) {
    await ensureKickoffTaskAfterWon(deal, proposalId);
    await ensureWelcomeAfterClientActivated(deal, proposalId);
  }
}

export interface AdvanceDealAfterInitialChargeSettledInput {
  proposalId: string;
  /** Sempre da Invoice já carregada no servidor (webhook Mercado Pago ou
   *  baixa manual) — nunca de body/query do browser. */
  tenantId: string;
  space: string;
}

/**
 * Financial gate do Deal (Client Activation/Conversion, Fase 9-PR2): o Deal
 * só vira Ganho quando TODAS as invoices marcadas como obrigação inicial da
 * proposta (`Invoice.isInitialCharge`, setado na criação — nunca inferido por
 * data/lineType/ordem/valor) estiverem PAID. Zero invoices iniciais, alguma
 * ainda PENDING, ou alguma CANCELLED: fica fechado (fail closed) até decisão
 * manual — nunca avança sozinho.
 *
 * Transição financeira crítica sobre soft-FKs (`Invoice.proposalId`,
 * `Proposal.dealId` — nenhum tem `@relation`): tenant/space vêm SEMPRE do
 * contexto já resolvido no servidor (a Invoice que acabou de ser paga),
 * nunca inferidos daqui. Proposal e Invoices são buscados já escopados — um
 * `proposalId` de outro tenant/space simplesmente não é encontrado. Antes de
 * chamar `markDealWon`, confirma também que o Deal apontado pelo soft-FK
 * `dealId` pertence ao MESMO tenant/space — se não pertencer (inconsistência
 * de soft-FK), fica fechado (fail closed) e só loga o incidente (ids, nunca
 * PII) via `logWarn`, sem ganhar Deal de outro escopo.
 *
 * Não importa nada de `propostas/repository.ts` de propósito: `propostas`
 * já depende de `financeiro` e `cobranca` depende de `propostas`, então esta
 * função vivendo em `propostas` criaria ciclo assim que `financeiro`
 * precisasse chamá-la (webhook Mercado Pago e baixa manual vivem em
 * `cobranca`/`financeiro`, ambos já podem depender de `crm` sem ciclo).
 *
 * Chamado depois que a Invoice já foi marcada PAID (webhook Mercado Pago ou
 * baixa manual) — nunca antes. Idempotente via o próprio guard de
 * `markDealWon` (inclusive sob concorrência — ver updateMany condicional
 * acima): seguro chamar de novo em replay de webhook ou reprocessamento.
 */
/**
 * Hotfix pós-#284 (item 7/8): a REGRA em si ("elegível pra WON = existe
 * pelo menos 1 initial charge E todas estão PAID") vive só aqui — nunca
 * reimplementada no reconciliador comercial (`comercial/reconciliacao.ts`),
 * que precisa da MESMA condição pra classificar em BATCH (várias Proposals
 * de uma vez) sem reconsultar o banco por Proposal.
 */
export function isInitialChargeGateEligible(
  initialChargeStatuses: string[],
): boolean {
  return (
    initialChargeStatuses.length > 0 &&
    initialChargeStatuses.every((status) => status === "PAID")
  );
}

export interface InitialChargeGateEvaluation {
  eligibleForWon: boolean;
  reason?: "no_initial_charge" | "charges_not_all_paid";
}

/**
 * Hotfix pós-#284 (item 7/8): extraído de `advanceDealAfterInitialChargeSettled`
 * pra ser a ÚNICA fonte de verdade sobre "esta Proposal já satisfez a
 * obrigação inicial?" — read-only (nunca escreve `Deal.stage`), reutilizada
 * tanto aqui quanto no classificador do reconciliador financeiro.
 */
export async function evaluateInitialChargeGate(params: {
  tenantId: string;
  space: string;
  proposalId: string;
}): Promise<InitialChargeGateEvaluation> {
  const initialInvoices = await prisma.invoice.findMany({
    where: {
      tenantId: params.tenantId,
      space: params.space,
      proposalId: params.proposalId,
      isInitialCharge: true,
      deletedAt: null,
      type: "RECEIVABLE",
    },
    select: { status: true },
  });
  if (initialInvoices.length === 0) {
    return { eligibleForWon: false, reason: "no_initial_charge" };
  }
  if (!isInitialChargeGateEligible(initialInvoices.map((i) => i.status))) {
    return { eligibleForWon: false, reason: "charges_not_all_paid" };
  }
  return { eligibleForWon: true };
}

export async function advanceDealAfterInitialChargeSettled(
  input: AdvanceDealAfterInitialChargeSettledInput,
): Promise<void> {
  const { proposalId, tenantId, space } = input;

  const proposal = await prisma.proposal.findFirst({
    where: { id: proposalId, tenantId, space, deletedAt: null },
    select: { dealId: true, clientId: true },
  });
  if (!proposal?.dealId) return;
  // Feature-062: sem cliente, o ganho espera o cadastro complementar.
  if (!proposal.clientId) return;

  const gate = await evaluateInitialChargeGate({ tenantId, space, proposalId });
  if (!gate.eligibleForWon) return;

  // Confirma o soft-FK antes de ganhar — Proposal.dealId não tem @relation,
  // então nada impede (a nível de banco) que aponte pra um Deal de outro
  // tenant/space numa inconsistência de dados. Nunca ganha nesse caso.
  const deal = await prisma.deal.findFirst({
    where: {
      id: proposal.dealId,
      tenantId,
      space,
      deletedAt: null,
    },
    select: { id: true },
  });
  if (!deal) {
    await logWarn({
      scope: "crm",
      action: "deal-advance-scope-mismatch",
      message:
        "Proposal.dealId aponta para um Deal fora do tenant/space da Invoice paga — Deal não avançado.",
      tenantId,
      space,
      metadata: { proposalId, dealId: proposal.dealId },
    });
    return;
  }

  // proposalId repassado explicitamente (PR11) — é o único chamador de
  // markDealWon hoje, e o único que sabe qual Proposal causou esta
  // ativação (necessário pra ancorar a idempotência do Kickoff).
  await markDealWon(deal.id, undefined, proposalId);
}

/** Timeline completa do negócio (proposta/contrato/cobrança + eventos próprios do CRM). */
export async function getDealTimeline(dealId: string) {
  return listCommercialEvents({ dealId });
}

export async function softDeleteDeal(id: string): Promise<void> {
  const existing = await getDeal(id);
  if (!existing) throw new NotFoundError("Negócio não encontrado");
  await prisma.deal.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}

// ------------------------------ Fase 6: necessidades + recomendação (§12) ------------------------------

/**
 * Extrai as necessidades (áreas técnicas + orçamento) da submissão de
 * onboarding vinculada ao negócio e persiste no Deal. `budgetMonthly` só é
 * preenchido automaticamente se ainda não houver valor manual — não
 * sobrescreve uma edição já feita pelo comercial. Regenerável a qualquer
 * momento (chamado de novo apaga o needsProfile anterior).
 */
export async function extractAndSaveNeeds(dealId: string): Promise<DealDTO> {
  const existing = await getDeal(dealId);
  if (!existing) throw new NotFoundError("Negócio não encontrado");

  const submission = await prisma.onboardingSubmission.findFirst({
    where: { dealId },
    select: { answers: true },
  });
  if (!submission) {
    throw new NotFoundError(
      "Nenhum diagnóstico de onboarding vinculado a este negócio",
    );
  }

  const result = extractNeedsFromOnboarding(
    submission.answers as Record<string, string | string[]>,
  );
  const d = await prisma.deal.update({
    where: { id: dealId },
    data: {
      needsProfile: result.signals as unknown as Prisma.InputJsonValue,
      ...(existing.budgetMonthly == null && result.budgetMonthly != null
        ? { budgetMonthly: result.budgetMonthly }
        : {}),
    },
    include: dealInclude,
  });
  const [dto] = await attachCatalogNames([toDealDTO(d)]);
  return dto;
}

/** Serviço/combo do catálogo resolvido para a recomendação, com o nome exibível. */
export interface DealRecommendation extends RecommendationResult {
  technicalAreaIds: string[];
  signals: NeedSignal[];
  budgetMonthly: number | null;
}

/** Lê o needsProfile já salvo no Deal e recomenda serviços/combos do catálogo por regras. */
export async function getDealRecommendation(
  dealId: string,
  spaceOverride?: SpaceId,
): Promise<DealRecommendation> {
  const space = spaceOverride ?? (await getActiveSpaceId());
  const tenantId = await getCurrentTenantId();
  const deal = await getDeal(dealId, spaceOverride);
  if (!deal) throw new NotFoundError("Negócio não encontrado");

  const technicalAreaIds = (deal.needsProfile ?? []).map((s) => s.areaId);
  const uniqueAreaIds = [...new Set(technicalAreaIds)];

  const [services, combos] = await Promise.all([
    prisma.service.findMany({
      where: {
        tenantId,
        space,
        active: true,
        deletedAt: null,
        technicalAreaId: { not: null },
      },
      select: {
        id: true,
        name: true,
        technicalAreaId: true,
        minPrice: true,
        idealPrice: true,
      },
    }),
    prisma.combo.findMany({
      where: {
        tenantId,
        space,
        status: "ACTIVE",
        deletedAt: null,
      },
      select: {
        id: true,
        name: true,
        minPrice: true,
        idealPrice: true,
        services: {
          select: { service: { select: { technicalAreaId: true } } },
        },
      },
    }),
  ]);

  const items: RecommendableItem[] = [
    ...services.map((s) => ({
      id: s.id,
      name: s.name,
      kind: "service" as const,
      technicalAreaIds: s.technicalAreaId ? [s.technicalAreaId] : [],
      idealPrice: dec(s.idealPrice),
      minPrice: dec(s.minPrice),
    })),
    ...combos.map((c) => ({
      id: c.id,
      name: c.name,
      kind: "combo" as const,
      technicalAreaIds: [
        ...new Set(
          c.services
            .map((cs) => cs.service.technicalAreaId)
            .filter((a): a is string => a != null),
        ),
      ],
      idealPrice: dec(c.idealPrice),
      minPrice: dec(c.minPrice),
    })),
  ];

  const result = recommend(items, uniqueAreaIds, deal.budgetMonthly);
  return {
    ...result,
    technicalAreaIds: uniqueAreaIds,
    signals: deal.needsProfile ?? [],
    budgetMonthly: deal.budgetMonthly,
  };
}

// ------------------------------ PR 4: Diagnóstico comercial progressivo ------------------------------

/**
 * `OnboardingSubmission.dealId` é soft-FK (sem `@relation`) — o `where`
 * precisa repetir `tenantId`/`space` explícitos, nunca confiar que um
 * `dealId` batendo já garante o escopo certo (revisão pós-#251). Se por
 * algum motivo houver mais de uma submissão pro mesmo Deal, a mais
 * recente (`updatedAt desc`) vence — seleção determinística, nunca
 * "a primeira que o banco devolver".
 */
async function suggestedPrefillFor(
  scope: { dealId: string; tenantId: string; space: string },
  current: CommercialDiagnosis | null,
): Promise<CommercialDiagnosisSuggestion | null> {
  const submission = await prisma.onboardingSubmission.findFirst({
    where: {
      dealId: scope.dealId,
      tenantId: scope.tenantId,
      space: scope.space,
    },
    orderBy: { updatedAt: "desc" },
    select: { answers: true },
  });
  if (!submission) return null;
  return computeSuggestedPrefill(
    submission.answers as Record<string, string | string[]>,
    current,
  );
}

async function digitalPresenceLinksFor(scope: {
  clientId: string | null;
  tenantId: string;
  space: string;
}): Promise<DealCommercialDiagnosisView["digitalPresenceLinks"]> {
  if (!scope.clientId) return {};
  const client = await prisma.client.findFirst({
    where: {
      id: scope.clientId,
      tenantId: scope.tenantId,
      space: scope.space,
      deletedAt: null,
    },
    select: { website: true, instagram: true, facebook: true },
  });
  if (!client) return {};

  return {
    ...(client.website && isHttpUrl(client.website)
      ? { site: client.website }
      : {}),
    ...(client.instagram && isHttpUrl(client.instagram)
      ? { instagram: client.instagram }
      : {}),
    ...(client.facebook && isHttpUrl(client.facebook)
      ? { facebook: client.facebook }
      : {}),
  };
}

/**
 * GET do diagnóstico: valor salvo + sugestão de pré-preenchimento (se
 * houver Onboarding vinculado a este negócio e ainda houver campo vazio) +
 * estado de conclusão derivado. Só leitura — a sugestão nunca é gravada
 * aqui, só quando o usuário salvar de fato via `saveDealCommercialDiagnosis`.
 */
export async function getDealCommercialDiagnosis(
  dealId: string,
): Promise<DealCommercialDiagnosisView> {
  const deal = await getDeal(dealId);
  if (!deal) throw new NotFoundError("Negócio não encontrado");

  const [suggestedPrefill, digitalPresenceLinks] = await Promise.all([
    suggestedPrefillFor(
      { dealId, tenantId: deal.tenantId, space: deal.space },
      deal.commercialDiagnosis,
    ),
    digitalPresenceLinksFor({
      clientId: deal.clientId,
      tenantId: deal.tenantId,
      space: deal.space,
    }),
  ]);

  return {
    commercialDiagnosis: deal.commercialDiagnosis,
    suggestedPrefill,
    digitalPresenceLinks,
    completion: computeDiagnosisCompletion(deal.commercialDiagnosis),
  };
}

/**
 * Lock consultivo por Deal — mesmo idioma de `clientes/identity.ts`/
 * `tarefas/repository.ts` (`pg_advisory_xact_lock(hashtext(...)::bigint)`,
 * 1ª linha dentro de `prisma.$transaction`). Namespace + tenant + space
 * evitam colisão com o domínio de lock de qualquer outro repositório e
 * contenção entre tenants/espaços diferentes; não carrega PII (só ids).
 */
async function acquireCommercialDiagnosisLock(
  tx: Prisma.TransactionClient,
  tenantId: string,
  space: string,
  dealId: string,
): Promise<void> {
  const key = `commercial-diagnosis:${tenantId}:${space}:${dealId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
}

export interface DealDigitalPresencePrefillResult {
  commercialDiagnosis: CommercialDiagnosis | null;
  appliedFields: DigitalPresencePrefillField[];
}

/**
 * Pré-preenchimento automático e conservador: sob o mesmo lock usado pelo
 * PATCH manual, relê o diagnóstico e grava apenas campos ainda nulos. Assim
 * uma edição manual concorrente ou anterior sempre vence o dado importado.
 */
export async function prefillDealDigitalPresence(
  dealId: string,
  prefill: DigitalPresenceDiagnosisPrefill,
  userId?: string,
): Promise<DealDigitalPresencePrefillResult> {
  const initial = await getDeal(dealId);
  if (!initial) throw new NotFoundError("Negócio não encontrado");
  const { tenantId, space } = initial;

  const result = await prisma.$transaction(
    async (tx) => {
      await acquireCommercialDiagnosisLock(tx, tenantId, space, dealId);
      const fresh = await tx.deal.findFirst({
        where: { id: dealId, tenantId, space, deletedAt: null },
        select: { commercialDiagnosis: true },
      });
      if (!fresh) throw new NotFoundError("Negócio não encontrado");

      const current = toCommercialDiagnosis(fresh.commercialDiagnosis);
      const before = computeDiagnosisCompletion(current);
      const merged = mergeDigitalPresencePrefill(current, prefill);
      if (merged.appliedFields.length > 0 && merged.commercialDiagnosis) {
        await tx.deal.update({
          where: { id: dealId },
          data: {
            commercialDiagnosis:
              merged.commercialDiagnosis as unknown as Prisma.InputJsonValue,
          },
        });
      }
      return { ...merged, before };
    },
    { timeout: 15_000 },
  );

  if (
    result.appliedFields.length > 0 &&
    result.before.state === "nao_iniciado"
  ) {
    await logCommercialEvent({
      tenantId,
      space,
      type: "deal.diagnosis_started",
      message: "Diagnóstico comercial pré-preenchido pela importação.",
      dealId,
      userId,
      metadata: {
        source: "PROSPECT_IMPORT",
        fields: result.appliedFields,
      },
    });
  }

  return {
    commercialDiagnosis: result.commercialDiagnosis,
    appliedFields: result.appliedFields,
  };
}

/**
 * PATCH do diagnóstico: mescla o patch (já validado pelo Zod dedicado, ver
 * rota) campo a campo no valor atual — nunca substitui um grupo inteiro —
 * e grava. Serializado por Deal via advisory lock (revisão pós-#251: duas
 * requisições concorrentes não podem mais gerar lost update nem duplicar
 * marco na timeline) — o merge usa sempre o `commercialDiagnosis` RELIDO
 * dentro da transação, sob o lock, nunca o snapshot de `getDeal` lido antes
 * de abrir a transação (esse só serve pra falhar cedo/pegar tenant+space).
 * `updatedAt` do diagnóstico é sempre recalculado no merge, nunca aceito do
 * client. Eventos de marco (deal.diagnosis_started/_completed) são
 * best-effort e ficam FORA da transação — timeline é secundária, uma falha
 * ao logar nunca pode corromper ou reverter o `commercialDiagnosis` já
 * commitado — mas a decisão de emiti-los usa o before/after calculado
 * dentro do lock, então duas chamadas concorrentes nunca duplicam marco.
 */
export async function saveDealCommercialDiagnosis(
  dealId: string,
  patch: CommercialDiagnosisPatch,
  userId?: string,
): Promise<DealCommercialDiagnosisView> {
  const initial = await getDeal(dealId);
  if (!initial) throw new NotFoundError("Negócio não encontrado");
  const { tenantId, space } = initial;

  const { before, after, merged } = await prisma.$transaction(
    async (tx) => {
      await acquireCommercialDiagnosisLock(tx, tenantId, space, dealId);

      const fresh = await tx.deal.findFirst({
        where: { id: dealId, tenantId, space, deletedAt: null },
        select: { commercialDiagnosis: true },
      });
      if (!fresh) throw new NotFoundError("Negócio não encontrado");

      const current = toCommercialDiagnosis(fresh.commercialDiagnosis);
      const before = computeDiagnosisCompletion(current);
      const merged = mergeCommercialDiagnosis(current, patch);
      const after = computeDiagnosisCompletion(merged);

      await tx.deal.update({
        where: { id: dealId },
        data: {
          commercialDiagnosis: merged as unknown as Prisma.InputJsonValue,
        },
      });

      return { before, after, merged };
    },
    { timeout: 15_000 },
  );

  const milestoneMetadata = {
    answeredCount: after.answeredCount,
    totalCount: after.totalCount,
  };
  if (before.state === "nao_iniciado" && after.state !== "nao_iniciado") {
    await logCommercialEvent({
      tenantId,
      space,
      type: "deal.diagnosis_started",
      message: "Diagnóstico comercial iniciado.",
      dealId,
      userId,
      metadata: milestoneMetadata,
    });
  }
  if (before.state !== "concluido" && after.state === "concluido") {
    await logCommercialEvent({
      tenantId,
      space,
      type: "deal.diagnosis_completed",
      message: "Diagnóstico comercial concluído.",
      dealId,
      userId,
      metadata: milestoneMetadata,
    });
  }

  return {
    commercialDiagnosis: merged,
    suggestedPrefill: await suggestedPrefillFor(
      { dealId, tenantId, space },
      merged,
    ),
    digitalPresenceLinks: await digitalPresenceLinksFor({
      clientId: initial.clientId,
      tenantId,
      space,
    }),
    completion: after,
  };
}
