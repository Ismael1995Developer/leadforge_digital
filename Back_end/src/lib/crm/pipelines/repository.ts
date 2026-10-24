/**
 * Repositório de Pipelines/Etapas configuráveis do CRM — LeadForge OS, CRM
 * Fase 2. Gerenciados em Configurações > CRM > Pipelines; consumidos pelo
 * Kanban (board por etapa) e pelo formulário de negócio (select de etapa).
 */

import { Prisma, type Pipeline, type PipelineStage } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import { slugify } from "../slug";
import type { PipelineDTO, PipelineStageDTO } from "./types";
import type {
  CreatePipelineInput,
  UpdatePipelineInput,
  CreateStageInput,
  UpdateStageInput,
} from "./validation";

// Fase 9 (Prospecção/Aquisição Digital): fonte única do pipeline padrão —
// usada tanto pelo auto-provisionamento (getDefaultPipeline) quanto pela
// criação explícita de qualquer pipeline novo (createPipeline). As 9 etapas
// e categorias espelham exatamente a migration
// 20260831135730_crm_prospeccao_aquisicao_digital (que evolui o pipeline
// "Comercial" já existente pro mesmo resultado, preservando ids) — um
// Space novo e um Space já migrado terminam no mesmo estado. Categoria
// reaproveitada de propósito pra Qualificação (DIAGNOSIS) e Negociação/
// Renegociação (NEGOTIATION, as duas): `stageId` já distingue cada etapa
// no funil; `Deal.stage` continua sendo só a categoria semântica larga —
// ver auditoria do PR (não precisa de DealStage novo).
const PROSPECTION_STAGE_SEED: {
  name: string;
  color: string;
  category: PipelineStage["category"];
}[] = [
  { name: "Novo Lead", color: "#f97316", category: "NEW_LEAD" },
  { name: "Abordagem", color: "#38bdf8", category: "CONTACTED" },
  { name: "Diagnóstico", color: "#a78bfa", category: "DIAGNOSIS" },
  { name: "Qualificação", color: "#2dd4bf", category: "DIAGNOSIS" },
  { name: "Negociação", color: "#fdba74", category: "NEGOTIATION" },
  { name: "Proposta Enviada", color: "#fbbf24", category: "PROPOSAL_SENT" },
  { name: "Renegociação", color: "#fb923c", category: "NEGOTIATION" },
  { name: "Fechado", color: "#34d399", category: "WON" },
  { name: "Perdido", color: "#f87171", category: "LOST" },
];

function toStageDTO(
  s: PipelineStage & { _count?: { deals: number } },
): PipelineStageDTO {
  return {
    id: s.id,
    pipelineId: s.pipelineId,
    name: s.name,
    slug: s.slug,
    color: s.color,
    category: s.category,
    order: s.order,
    isInitial: s.isInitial,
    active: s.active,
    defaultProbability: s.defaultProbability,
    maxDays: s.maxDays,
    dealCount: s._count?.deals,
  };
}

function toPipelineDTO(
  p: Pipeline & { stages: (PipelineStage & { _count?: { deals: number } })[] },
): PipelineDTO {
  return {
    id: p.id,
    space: p.space,
    name: p.name,
    isDefault: p.isDefault,
    order: p.order,
    active: p.active,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
    stages: p.stages
      .slice()
      .sort((a, b) => a.order - b.order)
      .map(toStageDTO),
  };
}

const includeStagesWithCount = {
  stages: { include: { _count: { select: { deals: true } } } },
} satisfies Prisma.PipelineInclude;

export async function listPipelines(
  tenantId: string,
  space: string,
  options?: { includeInactive?: boolean },
): Promise<PipelineDTO[]> {
  const rows = await prisma.pipeline.findMany({
    where: {
      tenantId,
      space,
      ...(options?.includeInactive ? {} : { active: true }),
    },
    orderBy: { order: "asc" },
    include: includeStagesWithCount,
  });
  return rows.map(toPipelineDTO);
}

export async function getPipeline(
  tenantId: string,
  space: string,
  id: string,
): Promise<PipelineDTO | null> {
  const row = await prisma.pipeline.findFirst({
    where: { id, tenantId, space },
    include: includeStagesWithCount,
  });
  return row ? toPipelineDTO(row) : null;
}

/**
 * Resolve uma etapa pelo slug SEM depender de `Pipeline.name` (nome é
 * editável pelo admin em Configurações > CRM > Pipelines — nunca deve virar
 * FK lógica). Sempre escopado por tenant+space+pipeline ativo, e exige
 * resultado NÃO AMBÍGUO: se mais de um pipeline ativo tiver uma etapa com
 * esse slug, falha fechado (retorna `null`) em vez de escolher uma
 * arbitrariamente — mesmo princípio de "nunca heurística por valor solto"
 * já aplicado no financial gate do Deal. Promovida de `sitePackages/leads.ts`
 * (Fase Aquisição Digital) pro PR 5 (Diagnóstico/Qualificação também
 * precisam resolver stage por slug, nunca por `Deal.stage`/categoria —
 * Diagnóstico e Qualificação compartilham a categoria `DIAGNOSIS`).
 *
 * `pipelineId` opcional (revisão de PR): quando o chamador já sabe em qual
 * pipeline o Deal está (caso de `concludeDiagnosis`/`concludeQualification`),
 * passar restringe a busca a essa pipeline específica — necessário porque
 * `createPipeline` semeia os MESMOS slugs padrão em qualquer pipeline nova
 * (`PROSPECTION_STAGE_SEED`); um espaço com 2+ pipelines ativas faria a
 * busca sem `pipelineId` encontrar mais de um match e falhar fechado por
 * ambiguidade, mesmo quando o Deal em questão está claramente numa delas.
 * Omitido, mantém o comportamento antigo (busca no espaço inteiro) — usado
 * por `sitePackages/leads.ts`, onde não há um Deal/pipeline de referência.
 *
 * `options.requireActiveStage` (default `true`, revisão final #253/#257):
 * também exige `PipelineStage.active` — correto pro ALVO de uma transição
 * (nunca aterrissar um Deal numa etapa desativada). Passar `false` resolve
 * a etapa ATUAL/de origem mesmo se foi desativada depois que Deals já
 * estavam nela — sem isso, `concludeDiagnosis`/`concludeQualification`
 * ficariam incapazes de mover pra frente um Deal preso numa etapa de
 * origem desativada (achado do revisor automático no PR #257): a etapa de
 * origem só precisa ser IDENTIFICADA (pra comparar com `Deal.stageId`),
 * nunca precisa aceitar NOVOS Deals.
 */
export async function findUniqueActiveStageBySlug(
  tenantId: string,
  space: string,
  slug: string,
  pipelineId?: string,
  options?: { requireActiveStage?: boolean },
  // Revisão final #260: opcional, default o client de módulo. Passar o
  // `tx` de uma transação em andamento permite resolver a stage alvo SOB
  // o mesmo advisory lock que releu o Deal — nunca calcular o alvo antes
  // do lock com um `pipelineId` que pode já estar obsoleto quando o lock
  // é finalmente adquirido (achado do revisor automático,
  // `advanceDealOnProposalSent`). `PrismaClient` satisfaz estruturalmente
  // `Prisma.TransactionClient` (mesmos delegates de model), então callers
  // fora de transação continuam funcionando sem passar nada.
  client: Prisma.TransactionClient = prisma,
): Promise<{
  id: string;
  pipelineId: string;
  category: PipelineStage["category"];
} | null> {
  const requireActiveStage = options?.requireActiveStage ?? true;
  const matches = await client.pipelineStage.findMany({
    where: {
      slug,
      ...(requireActiveStage ? { active: true } : {}),
      pipeline: {
        tenantId,
        space,
        active: true,
        ...(pipelineId ? { id: pipelineId } : {}),
      },
    },
    select: { id: true, pipelineId: true, category: true },
  });
  return matches.length === 1 ? matches[0] : null;
}

/**
 * Pipeline padrão do espaço: `isDefault` ativo, senão o primeiro ativo por
 * ordem. Se o espaço ainda não tem NENHUM pipeline (nunca usou o CRM até
 * agora), cria uma "Prospecção" com as 9 etapas de sempre
 * (`PROSPECTION_STAGE_SEED`) — mesmo resultado final da migration
 * 20260831135730 pra quem já tinha "Comercial", pra um espaço novo não
 * precisar de intervenção manual antes do Kanban funcionar.
 */
export async function getDefaultPipeline(
  tenantId: string,
  space: string,
): Promise<PipelineDTO> {
  const existing = await prisma.pipeline.findFirst({
    where: { tenantId, space, active: true },
    orderBy: [{ isDefault: "desc" }, { order: "asc" }],
    include: includeStagesWithCount,
  });
  if (existing) return toPipelineDTO(existing);

  const created = await prisma.pipeline.create({
    data: {
      tenantId,
      space,
      name: "Prospecção",
      isDefault: true,
      order: 0,
      stages: {
        create: PROSPECTION_STAGE_SEED.map((s, i) => ({
          name: s.name,
          slug: slugify(s.name),
          color: s.color,
          category: s.category,
          order: i,
          isInitial: i === 0,
        })),
      },
    },
    include: includeStagesWithCount,
  });
  return toPipelineDTO(created);
}

async function unsetOtherDefaultPipelines(
  tx: Prisma.TransactionClient,
  tenantId: string,
  space: string,
  exceptId?: string,
): Promise<void> {
  await tx.pipeline.updateMany({
    where: { tenantId, space, isDefault: true, id: { not: exceptId } },
    data: { isDefault: false },
  });
}

export async function createPipeline(
  tenantId: string,
  space: string,
  input: CreatePipelineInput,
): Promise<PipelineDTO> {
  return prisma.$transaction(async (tx) => {
    if (input.isDefault) {
      await unsetOtherDefaultPipelines(tx, tenantId, space);
    }
    const order =
      input.order ?? (await tx.pipeline.count({ where: { tenantId, space } }));
    const created = await tx.pipeline.create({
      data: {
        tenantId,
        space,
        name: input.name,
        isDefault: input.isDefault ?? false,
        order,
        stages: {
          create: PROSPECTION_STAGE_SEED.map((s, i) => ({
            name: s.name,
            slug: slugify(s.name),
            color: s.color,
            category: s.category,
            order: i,
            isInitial: i === 0,
          })),
        },
      },
      include: includeStagesWithCount,
    });
    return toPipelineDTO(created);
  });
}

async function findOwnedPipelineOrThrow(
  tenantId: string,
  space: string,
  id: string,
): Promise<Pipeline> {
  const existing = await prisma.pipeline.findFirst({
    where: { id, tenantId, space },
  });
  if (!existing) throw new NotFoundError("Pipeline não encontrado.");
  return existing;
}

export async function updatePipeline(
  tenantId: string,
  space: string,
  id: string,
  input: UpdatePipelineInput,
): Promise<PipelineDTO> {
  await findOwnedPipelineOrThrow(tenantId, space, id);
  const updated = await prisma.$transaction(async (tx) => {
    if (input.isDefault) {
      await unsetOtherDefaultPipelines(tx, tenantId, space, id);
    }
    return tx.pipeline.update({
      where: { id },
      data: {
        name: input.name ?? undefined,
        isDefault: input.isDefault ?? undefined,
        order: input.order ?? undefined,
        active: input.active ?? undefined,
      },
      include: includeStagesWithCount,
    });
  });
  return toPipelineDTO(updated);
}

/** Nunca apaga (preserva os negócios e o histórico) — só some da lista de pipelines ativos. */
export async function archivePipeline(
  tenantId: string,
  space: string,
  id: string,
): Promise<PipelineDTO> {
  return updatePipeline(tenantId, space, id, { active: false });
}

export async function reactivatePipeline(
  tenantId: string,
  space: string,
  id: string,
): Promise<PipelineDTO> {
  return updatePipeline(tenantId, space, id, { active: true });
}

// ------------------------------ Etapas ------------------------------

async function findOwnedStageOrThrow(
  tenantId: string,
  space: string,
  id: string,
): Promise<PipelineStage & { pipeline: Pipeline }> {
  const stage = await prisma.pipelineStage.findFirst({
    where: { id, pipeline: { tenantId, space } },
    include: { pipeline: true },
  });
  if (!stage) throw new NotFoundError("Etapa não encontrada.");
  return stage;
}

async function unsetOtherInitialStages(
  tx: Prisma.TransactionClient,
  pipelineId: string,
  exceptId?: string,
): Promise<void> {
  await tx.pipelineStage.updateMany({
    where: { pipelineId, isInitial: true, id: { not: exceptId } },
    data: { isInitial: false },
  });
}

export async function createStage(
  tenantId: string,
  space: string,
  pipelineId: string,
  input: CreateStageInput,
): Promise<PipelineStageDTO> {
  await findOwnedPipelineOrThrow(tenantId, space, pipelineId);
  const slug = slugify(input.name);
  try {
    return await prisma.$transaction(async (tx) => {
      if (input.isInitial) await unsetOtherInitialStages(tx, pipelineId);
      const order =
        input.order ??
        (await tx.pipelineStage.count({ where: { pipelineId } }));
      const created = await tx.pipelineStage.create({
        data: {
          pipelineId,
          name: input.name,
          slug,
          color: input.color ?? null,
          category: input.category,
          order,
          isInitial: input.isInitial ?? false,
          defaultProbability: input.defaultProbability ?? null,
          maxDays: input.maxDays ?? null,
        },
        include: { _count: { select: { deals: true } } },
      });
      return toStageDTO(created);
    });
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      throw new BadRequestError(
        "Já existe uma etapa com esse nome neste pipeline.",
      );
    }
    throw err;
  }
}

export async function updateStage(
  tenantId: string,
  space: string,
  id: string,
  input: UpdateStageInput,
): Promise<PipelineStageDTO> {
  const existing = await findOwnedStageOrThrow(tenantId, space, id);
  const updated = await prisma.$transaction(async (tx) => {
    if (input.isInitial)
      await unsetOtherInitialStages(tx, existing.pipelineId, id);
    return tx.pipelineStage.update({
      where: { id },
      data: {
        name: input.name ?? undefined,
        color: input.color === undefined ? undefined : input.color,
        category: input.category ?? undefined,
        order: input.order ?? undefined,
        isInitial: input.isInitial ?? undefined,
        active: input.active ?? undefined,
        defaultProbability:
          input.defaultProbability === undefined
            ? undefined
            : input.defaultProbability,
        maxDays: input.maxDays === undefined ? undefined : input.maxDays,
      },
      include: { _count: { select: { deals: true } } },
    });
  });
  return toStageDTO(updated);
}

/** Reordena as etapas do pipeline conforme a lista completa de ids recebida. */
export async function reorderStages(
  tenantId: string,
  space: string,
  pipelineId: string,
  stageIds: string[],
): Promise<void> {
  await findOwnedPipelineOrThrow(tenantId, space, pipelineId);
  const owned = await prisma.pipelineStage.findMany({
    where: { pipelineId },
    select: { id: true },
  });
  const ownedIds = new Set(owned.map((s) => s.id));
  if (
    stageIds.length !== owned.length ||
    stageIds.some((id) => !ownedIds.has(id))
  ) {
    throw new BadRequestError("Lista de etapas inválida para este pipeline.");
  }
  await prisma.$transaction(
    stageIds.map((id, i) =>
      prisma.pipelineStage.update({ where: { id }, data: { order: i } }),
    ),
  );
}

/** Só apaga se a etapa não tiver negócios — evita perder o vínculo dos que já estão nela. */
export async function deleteStage(
  tenantId: string,
  space: string,
  id: string,
): Promise<void> {
  const existing = await findOwnedStageOrThrow(tenantId, space, id);
  const dealCount = await prisma.deal.count({
    where: { stageId: id, deletedAt: null },
  });
  if (dealCount > 0) {
    throw new BadRequestError(
      `Mova os ${dealCount} negócio(s) desta etapa para outra etapa antes de excluí-la.`,
    );
  }
  const remaining = await prisma.pipelineStage.count({
    where: { pipelineId: existing.pipelineId },
  });
  if (remaining <= 1) {
    throw new BadRequestError("O pipeline precisa de pelo menos uma etapa.");
  }
  await prisma.pipelineStage.delete({ where: { id } });
}
