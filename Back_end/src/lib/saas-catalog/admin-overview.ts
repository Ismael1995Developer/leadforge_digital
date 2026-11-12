/**
 * Resumo da Visão geral da Gestão SaaS (Feature-019.2). Só leitura.
 *
 * Reusa o que já existe, sem fonte nova: a distribuição por etapa vem dos
 * negócios do CRM "SaaS Gestão" (projeção dos fatos, Feature-018.2), e o estado
 * do cadastro vem de `currentSignupRelease` e da chave `SAAS_PUBLIC_SIGNUP`.
 * Nenhum preço, valor ou dado pessoal de membro sai daqui.
 */

import type { PrismaClient } from "@prisma/client";
import { countOpenSupportRequests } from "@backend/lib/saas-support/admin";
import { publicSignupEnabled } from "@backend/lib/saas-signup/access";
import { AGENCY_CRM_SPACE, AGENCY_CRM_TENANT_ID } from "../saas-crm/agency";
import { SAAS_PIPELINE_NAME, SAAS_STAGE_SEED } from "../saas-crm/pipeline";
import type { SaasCrmStageSlug } from "../saas-crm/stage";
import { currentSignupRelease } from "./release";
import type { SaasProductKey } from "./types";

const PRODUCT_KEYS: readonly SaasProductKey[] = [
  "leadforge_flow",
  "erp_juridico",
];
const DAY_MS = 24 * 60 * 60 * 1000;

export interface SaasAdminOverview {
  generatedAt: string;
  organizations: {
    total: number;
    /** Criadas nos últimos 30 dias. */
    last30Days: number;
    /** Organizações sem negócio no CRM (a projeção converge em até 1 h). */
    withoutDeal: number;
  };
  /** Todas as etapas, na ordem do CRM, inclusive as zeradas. */
  byStage: { slug: SaasCrmStageSlug; label: string; count: number }[];
  /** Etapa "Em risco" (cobrança atrasada, só leitura ou suspensa). */
  atRisk: number;
  /** Chamados dos clientes ainda sem desfecho (019.8). */
  openSupportRequests: number;
  signup: {
    /** `SAAS_PUBLIC_SIGNUP` ligada no servidor (chave-mestra). */
    serverEnabled: boolean;
    products: {
      productKey: SaasProductKey;
      /** Há versão liberada para o cadastro Free (canal `signup_default`). */
      released: boolean;
      releasedAt: string | null;
    }[];
  };
}

/** Une a contagem por etapa à ordem e aos rótulos do CRM. Pura. */
export function buildStageBreakdown(
  counts: ReadonlyMap<string, number>,
): SaasAdminOverview["byStage"] {
  return SAAS_STAGE_SEED.map((s) => ({
    slug: s.slug,
    label: s.name,
    count: counts.get(s.slug) ?? 0,
  }));
}

export async function getSaasAdminOverview(
  db: PrismaClient,
  now: Date = new Date(),
): Promise<SaasAdminOverview> {
  const since = new Date(now.getTime() - 30 * DAY_MS);
  const dealWhere = {
    tenantId: AGENCY_CRM_TENANT_ID,
    space: AGENCY_CRM_SPACE,
    saasOrganizationId: { not: null },
    deletedAt: null,
  } as const;

  const [total, last30Days, stages, grouped, releases, openSupport] =
    await Promise.all([
      db.saasOrganization.count(),
      db.saasOrganization.count({ where: { createdAt: { gte: since } } }),
      db.pipelineStage.findMany({
        where: {
          pipeline: {
            tenantId: AGENCY_CRM_TENANT_ID,
            space: AGENCY_CRM_SPACE,
            name: SAAS_PIPELINE_NAME,
          },
        },
        select: { id: true, slug: true },
      }),
      db.deal.groupBy({
        by: ["stageId"],
        where: dealWhere,
        _count: { _all: true },
      }),
      Promise.all(PRODUCT_KEYS.map((key) => currentSignupRelease(db, key))),
      countOpenSupportRequests(db),
    ]);

  const slugById = new Map(stages.map((s) => [s.id, s.slug]));
  const counts = new Map<string, number>();
  let withDeal = 0;
  for (const row of grouped) {
    const slug = row.stageId ? slugById.get(row.stageId) : undefined;
    withDeal += row._count._all;
    if (slug) counts.set(slug, (counts.get(slug) ?? 0) + row._count._all);
  }
  const byStage = buildStageBreakdown(counts);

  return {
    generatedAt: now.toISOString(),
    organizations: {
      total,
      last30Days,
      withoutDeal: Math.max(0, total - withDeal),
    },
    byStage,
    atRisk: counts.get("saas_em_risco") ?? 0,
    openSupportRequests: openSupport,
    signup: {
      serverEnabled: publicSignupEnabled(),
      products: PRODUCT_KEYS.map((productKey, i) => ({
        productKey,
        released: releases[i] !== null,
        releasedAt: releases[i]?.releasedAt.toISOString() ?? null,
      })),
    },
  };
}
