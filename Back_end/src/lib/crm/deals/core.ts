/**
 * Núcleo de negócio do CRM — Feature-017.3c-2.
 *
 * CRUD, quadro e troca de etapa de um negócio SEM nenhum efeito da agência
 * (proposta, ativação de cliente, kickoff, Meta, n8n, e-mail comercial,
 * catálogo de serviços). É o que o cliente SaaS opera. O fluxo comercial da
 * agência continua em `lib/crm/repository.ts`, que usa daqui o que é comum
 * (`wonLostAtPatch`).
 *
 * Regras:
 *  - tenant e espaço vêm do escopo (`getCurrentTenantId`/`getActiveSpaceId`);
 *    toda leitura e escrita filtra pelos dois;
 *  - relação só dentro do mesmo tenant e espaço: contato, funil, etapa e
 *    responsável de outro lugar são recusados (400 genérico, sem dizer de quem);
 *  - ganho e perda são manuais aqui (D42: liberam vaga); perda exige motivo;
 *    reabrir (sair de ganho/perda) volta a consumir `openDeals`;
 *  - escrita recebe o `tx` do `withQuota` (cota e plano na mesma transação).
 */

import type { DealStage, Prisma } from "@prisma/client";
import { BadRequestError, NotFoundError } from "@backend/lib/api-errors";
import { prisma } from "@backend/lib/prisma";
import { getDefaultPipeline } from "@backend/lib/crm/pipelines/repository";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";

type Db = Prisma.TransactionClient | typeof prisma;

const TERMINAL: readonly DealStage[] = ["WON", "LOST"];

/** Marca `wonAt`/`lostAt` só na ENTRADA da categoria (KPIs comerciais). */
export function wonLostAtPatch(
  fromStage: DealStage | null,
  toStage: DealStage,
): { wonAt?: Date; lostAt?: Date } {
  if (fromStage === toStage) return {};
  if (toStage === "WON") return { wonAt: new Date() };
  if (toStage === "LOST") return { lostAt: new Date() };
  return {};
}

export interface CoreDealDTO {
  id: string;
  title: string;
  pipelineId: string | null;
  stageId: string | null;
  stage: DealStage;
  position: number;
  estimatedValue: number | null;
  contactId: string | null;
  contactName: string | null;
  assigneeId: string | null;
  assigneeName: string | null;
  nextAction: string | null;
  nextActionAt: string | null;
  lossReason: string | null;
  wonAt: string | null;
  lostAt: string | null;
  createdAt: string;
  updatedAt: string;
}

const coreInclude = {
  contact: { select: { name: true } },
  assignee: { select: { name: true } },
} satisfies Prisma.DealInclude;

type CoreDealRow = Prisma.DealGetPayload<{ include: typeof coreInclude }>;

function toCoreDTO(d: CoreDealRow): CoreDealDTO {
  const iso = (v: Date | null) => (v ? v.toISOString() : null);
  return {
    id: d.id,
    title: d.title,
    pipelineId: d.pipelineId,
    stageId: d.stageId,
    stage: d.stage,
    position: d.position,
    estimatedValue: d.estimatedValue ? Number(d.estimatedValue) : null,
    contactId: d.contactId,
    contactName: d.contact?.name ?? null,
    assigneeId: d.assigneeId,
    assigneeName: d.assignee?.name ?? null,
    nextAction: d.nextAction,
    nextActionAt: iso(d.nextActionAt),
    lossReason: d.lossReason,
    wonAt: iso(d.wonAt),
    lostAt: iso(d.lostAt),
    createdAt: d.createdAt.toISOString(),
    updatedAt: d.updatedAt.toISOString(),
  };
}

async function scope() {
  return {
    tenantId: await getCurrentTenantId(),
    space: await getActiveSpaceId(),
  };
}

/** Negócios abertos do tenant: o consumo de `openDeals` (medido no servidor). */
export function countOpenDeals(
  db: Db,
  tenantId: string,
  space: string,
): Promise<number> {
  return db.deal.count({
    where: {
      tenantId,
      space,
      deletedAt: null,
      stage: { notIn: [...TERMINAL] },
    },
  });
}

// ── Validação de relações (mesmo tenant e espaço) ──────────────────────────

const INVALIDO = (campo: string) => new BadRequestError(`${campo} inválido.`);

async function assertContact(
  db: Db,
  id: string | null | undefined,
  t: string,
  s: string,
) {
  if (!id) return;
  const ok = await db.crmContact.findFirst({
    where: { id, tenantId: t, space: s, deletedAt: null },
    select: { id: true },
  });
  if (!ok) throw INVALIDO("Contato");
}

/** Responsável: precisa ter vínculo ativo com o tenant do negócio. */
async function assertAssignee(
  db: Db,
  id: string | null | undefined,
  t: string,
) {
  if (!id) return;
  const ok = await db.tenantMembership.findFirst({
    where: { tenantId: t, userId: id, active: true, user: { active: true } },
    select: { id: true },
  });
  if (!ok) throw INVALIDO("Responsável");
}

/** Etapa ativa de um funil ativo do mesmo tenant e espaço. */
async function stageInScope(db: Db, stageId: string, t: string, s: string) {
  const stage = await db.pipelineStage.findFirst({
    where: {
      id: stageId,
      active: true,
      pipeline: { tenantId: t, space: s, active: true },
    },
    select: { id: true, pipelineId: true, category: true },
  });
  if (!stage) throw INVALIDO("Etapa");
  return stage;
}

// ── Leitura ─────────────────────────────────────────────────────────────────

export async function getDealCore(
  id: string,
  db: Db = prisma,
): Promise<CoreDealDTO | null> {
  const { tenantId, space } = await scope();
  const d = await db.deal.findFirst({
    where: { id, tenantId, space, deletedAt: null },
    include: coreInclude,
  });
  return d ? toCoreDTO(d) : null;
}

export interface CoreBoard {
  pipeline: { id: string; name: string };
  stages: {
    id: string;
    name: string;
    color: string | null;
    category: DealStage;
    deals: CoreDealDTO[];
  }[];
}

/** Quadro de um funil (o padrão do espaço, se nenhum for pedido). */
export async function getBoardCore(filters: {
  pipelineId?: string;
  q?: string;
}): Promise<CoreBoard> {
  const { tenantId, space } = await scope();
  const pipeline = filters.pipelineId
    ? await prisma.pipeline.findFirst({
        where: { id: filters.pipelineId, tenantId, space, active: true },
        select: { id: true, name: true },
      })
    : await getDefaultPipeline(tenantId, space);
  if (!pipeline) throw new NotFoundError("Funil não encontrado");

  const [stages, deals] = await Promise.all([
    prisma.pipelineStage.findMany({
      where: { pipelineId: pipeline.id, active: true },
      orderBy: { order: "asc" },
      select: { id: true, name: true, color: true, category: true },
    }),
    prisma.deal.findMany({
      where: {
        tenantId,
        space,
        deletedAt: null,
        pipelineId: pipeline.id,
        ...(filters.q
          ? { title: { contains: filters.q, mode: "insensitive" } }
          : {}),
      },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      include: coreInclude,
      take: 500,
    }),
  ]);
  return {
    pipeline: { id: pipeline.id, name: pipeline.name },
    stages: stages.map((s) => ({
      ...s,
      deals: deals.filter((d) => d.stageId === s.id).map(toCoreDTO),
    })),
  };
}

/** Opções para seletores (id e título), com busca. */
export async function listDealOptionsCore(q?: string) {
  const { tenantId, space } = await scope();
  return prisma.deal.findMany({
    where: {
      tenantId,
      space,
      deletedAt: null,
      ...(q ? { title: { contains: q, mode: "insensitive" } } : {}),
    },
    orderBy: { updatedAt: "desc" },
    take: 20,
    select: { id: true, title: true },
  });
}

/** Histórico do negócio (trilha do próprio tenant). */
export async function getDealTimelineCore(id: string) {
  const { tenantId, space } = await scope();
  const existe = await prisma.deal.findFirst({
    where: { id, tenantId, space, deletedAt: null },
    select: { id: true },
  });
  if (!existe) throw new NotFoundError("Negócio não encontrado");
  const eventos = await prisma.commercialFlowEvent.findMany({
    where: { tenantId, dealId: id },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: { id: true, type: true, message: true, createdAt: true },
  });
  return eventos.map((e) => ({ ...e, createdAt: e.createdAt.toISOString() }));
}

// ── Escrita (sempre com o `tx` do withQuota) ───────────────────────────────

export interface CoreDealCreate {
  title: string;
  pipelineId?: string;
  stageId?: string;
  contactId?: string | null;
  assigneeId?: string | null;
  estimatedValue?: number | null;
  nextAction?: string | null;
  nextActionAt?: string | null;
}

export async function createDealCore(
  tx: Db,
  input: CoreDealCreate,
  userId: string | null,
): Promise<CoreDealDTO> {
  const { tenantId, space } = await scope();
  await assertContact(tx, input.contactId, tenantId, space);
  await assertAssignee(tx, input.assigneeId, tenantId);

  let stage: { id: string; pipelineId: string; category: DealStage };
  if (input.stageId) {
    stage = await stageInScope(tx, input.stageId, tenantId, space);
    if (input.pipelineId && input.pipelineId !== stage.pipelineId) {
      throw INVALIDO("Funil");
    }
  } else {
    const pipeline = input.pipelineId
      ? await tx.pipeline.findFirst({
          where: { id: input.pipelineId, tenantId, space, active: true },
          select: { id: true },
        })
      : await getDefaultPipeline(tenantId, space);
    if (!pipeline) throw INVALIDO("Funil");
    const initial = await tx.pipelineStage.findFirst({
      where: { pipelineId: pipeline.id, active: true },
      orderBy: [{ isInitial: "desc" }, { order: "asc" }],
      select: { id: true, pipelineId: true, category: true },
    });
    if (!initial) throw INVALIDO("Funil");
    stage = initial;
  }
  // Perder pede motivo: não se cria negócio já perdido.
  if (stage.category === "LOST") throw INVALIDO("Etapa");

  const position = await tx.deal.count({
    where: { tenantId, space, stageId: stage.id, deletedAt: null },
  });
  const d = await tx.deal.create({
    data: {
      tenantId,
      space,
      title: input.title,
      pipelineId: stage.pipelineId,
      stageId: stage.id,
      stage: stage.category,
      position,
      contactId: input.contactId ?? null,
      assigneeId: input.assigneeId ?? null,
      estimatedValue: input.estimatedValue ?? null,
      nextAction: input.nextAction ?? null,
      nextActionAt: input.nextActionAt ? new Date(input.nextActionAt) : null,
      createdById: userId,
      ...wonLostAtPatch(null, stage.category),
    },
    include: coreInclude,
  });
  return toCoreDTO(d);
}

export type CoreDealUpdate = Omit<CoreDealCreate, "pipelineId" | "stageId">;

export async function updateDealCore(
  tx: Db,
  id: string,
  input: Partial<CoreDealUpdate>,
): Promise<CoreDealDTO> {
  const { tenantId, space } = await scope();
  const existing = await tx.deal.findFirst({
    where: { id, tenantId, space, deletedAt: null },
    select: { id: true },
  });
  if (!existing) throw new NotFoundError("Negócio não encontrado");
  await assertContact(tx, input.contactId, tenantId, space);
  await assertAssignee(tx, input.assigneeId, tenantId);
  const d = await tx.deal.update({
    where: { id },
    data: {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.contactId !== undefined ? { contactId: input.contactId } : {}),
      ...(input.assigneeId !== undefined
        ? { assigneeId: input.assigneeId }
        : {}),
      ...(input.estimatedValue !== undefined
        ? { estimatedValue: input.estimatedValue }
        : {}),
      ...(input.nextAction !== undefined
        ? { nextAction: input.nextAction }
        : {}),
      ...(input.nextActionAt !== undefined
        ? {
            nextActionAt: input.nextActionAt
              ? new Date(input.nextActionAt)
              : null,
          }
        : {}),
    },
    include: coreInclude,
  });
  return toCoreDTO(d);
}

/** O negócio está em ganho/perda e o destino é aberto: reabertura (consome cota). */
export async function isReopening(
  id: string,
  stageId: string,
): Promise<boolean> {
  const { tenantId, space } = await scope();
  const [deal, target] = await Promise.all([
    prisma.deal.findFirst({
      where: { id, tenantId, space, deletedAt: null },
      select: { stage: true },
    }),
    prisma.pipelineStage.findFirst({
      where: { id: stageId, pipeline: { tenantId, space } },
      select: { category: true },
    }),
  ]);
  return Boolean(
    deal &&
      target &&
      TERMINAL.includes(deal.stage) &&
      !TERMINAL.includes(target.category),
  );
}

export async function moveDealCore(
  tx: Db,
  id: string,
  input: { stageId: string; position?: number; lossReason?: string | null },
): Promise<{
  deal: CoreDealDTO;
  fromStageId: string | null;
  changed: boolean;
}> {
  const { tenantId, space } = await scope();
  // Um negócio por vez: dois movimentos simultâneos não se cruzam.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`deal-move:${id}`})::bigint)`;
  const existing = await tx.deal.findFirst({
    where: { id, tenantId, space, deletedAt: null },
    select: { id: true, stage: true, stageId: true, pipelineId: true },
  });
  if (!existing) throw new NotFoundError("Negócio não encontrado");
  const target = await stageInScope(tx, input.stageId, tenantId, space);
  if (existing.pipelineId && target.pipelineId !== existing.pipelineId) {
    throw INVALIDO("Etapa");
  }
  const reason = input.lossReason?.trim() ?? "";
  if (
    target.category === "LOST" &&
    existing.stage !== "LOST" &&
    reason.length < 3
  ) {
    throw new BadRequestError("Informe o motivo da perda.");
  }
  const position =
    input.position ??
    (await tx.deal.count({
      where: { tenantId, space, stageId: target.id, deletedAt: null },
    }));
  const d = await tx.deal.update({
    where: { id },
    data: {
      stageId: target.id,
      stage: target.category,
      position,
      ...(target.category === "LOST" && reason ? { lossReason: reason } : {}),
      ...wonLostAtPatch(existing.stage, target.category),
    },
    include: coreInclude,
  });
  return {
    deal: toCoreDTO(d),
    fromStageId: existing.stageId,
    changed: existing.stageId !== target.id,
  };
}

export async function softDeleteDealCore(tx: Db, id: string): Promise<void> {
  const { tenantId, space } = await scope();
  const r = await tx.deal.updateMany({
    where: { id, tenantId, space, deletedAt: null },
    data: { deletedAt: new Date() },
  });
  if (r.count === 0) throw new NotFoundError("Negócio não encontrado");
}
