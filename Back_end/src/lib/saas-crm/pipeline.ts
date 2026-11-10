/**
 * Garante a pipeline "SaaS Gestão" e suas etapas — Feature-018.2.
 *
 * A migration da 018.1 cria a pipeline onde já existe a "Prospecção" padrão.
 * Aqui ela é garantida por código para os demais casos (banco novo, teste,
 * tenant sem a migration): idempotente, achada por (tenant, espaço, nome) e
 * criada sob advisory lock, para duas sincronizações simultâneas não criarem
 * duas. As etapas espelham a migration (slug, nome, cor, categoria, ordem).
 *
 * Pipeline arquivada pelo dono continua sendo usada: os negócios já moram nela.
 */

import type { DealStage, Prisma } from "@prisma/client";
import type { SaasCrmStageSlug } from "./stage";

type Tx = Prisma.TransactionClient;

export const SAAS_PIPELINE_NAME = "SaaS Gestão";

export const SAAS_STAGE_SEED: readonly {
  slug: SaasCrmStageSlug;
  name: string;
  color: string;
  category: DealStage;
}[] = [
  {
    slug: "saas_cadastro",
    name: "Cadastro",
    color: "#f97316",
    category: "NEW_LEAD",
  },
  {
    slug: "saas_free_ativo",
    name: "Free ativo",
    color: "#38bdf8",
    category: "CONTACTED",
  },
  { slug: "saas_plus", name: "Plus", color: "#2dd4bf", category: "WON" },
  { slug: "saas_premium", name: "Premium", color: "#34d399", category: "WON" },
  {
    slug: "saas_em_risco",
    name: "Em risco",
    color: "#fbbf24",
    category: "NEGOTIATION",
  },
  {
    slug: "saas_cancelada",
    name: "Cancelada",
    color: "#f87171",
    category: "LOST",
  },
];

export interface SaasPipeline {
  pipelineId: string;
  stages: ReadonlyMap<SaasCrmStageSlug, { id: string; category: DealStage }>;
}

export async function ensureSaasGestaoPipeline(
  tx: Tx,
  tenantId: string,
  space: string,
): Promise<SaasPipeline> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`saas-crm-pipeline:${tenantId}:${space}`})::bigint)`;

  let pipeline = await tx.pipeline.findFirst({
    where: { tenantId, space, name: SAAS_PIPELINE_NAME },
    select: { id: true },
  });
  if (!pipeline) {
    const order = await tx.pipeline.count({ where: { tenantId, space } });
    pipeline = await tx.pipeline.create({
      data: {
        tenantId,
        space,
        name: SAAS_PIPELINE_NAME,
        isDefault: false,
        order,
      },
      select: { id: true },
    });
  }

  const existing = await tx.pipelineStage.findMany({
    where: { pipelineId: pipeline.id },
    select: { id: true, slug: true, category: true },
  });
  const bySlug = new Map(existing.map((s) => [s.slug, s]));

  for (const [i, seed] of SAAS_STAGE_SEED.entries()) {
    if (bySlug.has(seed.slug)) continue;
    const created = await tx.pipelineStage.create({
      data: {
        pipelineId: pipeline.id,
        name: seed.name,
        slug: seed.slug,
        color: seed.color,
        category: seed.category,
        order: i,
        isInitial: i === 0,
      },
      select: { id: true, slug: true, category: true },
    });
    bySlug.set(created.slug, created);
  }

  const stages = new Map<
    SaasCrmStageSlug,
    { id: string; category: DealStage }
  >();
  for (const seed of SAAS_STAGE_SEED) {
    const s = bySlug.get(seed.slug)!;
    stages.set(seed.slug, { id: s.id, category: s.category });
  }
  return { pipelineId: pipeline.id, stages };
}
