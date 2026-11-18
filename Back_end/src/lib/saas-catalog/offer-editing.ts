/**
 * Edição de oferta pelo painel — Feature-018.4.
 *
 * Editar é PUBLICAR UMA NOVA VERSÃO, imutável, a partir da última versão
 * publicada: preço de Plus/Premium e cotas de módulos que já existem. A versão
 * antiga nunca muda — quem já assina mantém exatamente a que contratou
 * (`SaasOrganizationProduct.offerVersionId` não é tocado).
 *
 * Publicar é INERTE: não libera para o cadastro nem migra ninguém. Liberar e
 * migrar são os atos separados, auditados e fechados em produção da
 * Feature-015 (`release.ts`, `version-admin.ts`). O preço sai como
 * `internal_test`, ou como `approved` (preço comercial, D6, Feature-022.2)
 * quando quem publica pede e CONFIRMA a etapa comercial.
 *
 * Garantias: Master humano (conferido de novo aqui), um publicador por produto
 * por vez (advisory lock), a versão-base enviada precisa ser a última
 * publicada (outro Master pode ter publicado antes) e uma publicação que não
 * muda nada é recusada.
 */

import { ConflictError } from "@backend/lib/api-errors";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import {
  AGENCY_CRM_SPACE,
  AGENCY_CRM_TENANT_ID,
} from "@backend/lib/saas-crm/agency";
import { prisma } from "@backend/lib/prisma";
import { saasTransaction } from "@backend/lib/saas-billing/transaction";

import {
  applyOfferPatch,
  describeOfferChanges,
  type OfferPatch,
} from "./offer-patch";
import { SaasCatalogError, parseOfferSnapshot } from "./publication";
import { assertAuthorizedActor } from "./release";
import { publishOfferVersion } from "./repository";
import { ensureProductModules } from "./bootstrap";
import {
  addonOnlyMetrics,
  catalogModuleKeys,
  catalogModuleTemplate,
} from "./draft-catalog";
import type {
  LimitMap,
  OfferPricingStage,
  SaasPackageCode,
  SaasProductKey,
} from "./types";

type Db = Pick<typeof prisma, "saasProduct" | "saasOfferVersion">;

/** Última versão PUBLICADA de um produto, já validada. */
export async function latestPublished(db: Db, productKey: SaasProductKey) {
  const product = await db.saasProduct.findUnique({
    where: { key: productKey },
    select: { id: true },
  });
  if (!product) throw new SaasCatalogError("NOT_FOUND", "produto inexistente");
  const version = await db.saasOfferVersion.findFirst({
    where: { productId: product.id, publishedAt: { not: null } },
    orderBy: { versionNumber: "desc" },
    select: { id: true, versionNumber: true, snapshot: true },
  });
  if (!version) {
    throw new SaasCatalogError("NOT_FOUND", "produto sem versão publicada");
  }
  const highest = await db.saasOfferVersion.findFirst({
    where: { productId: product.id },
    orderBy: { versionNumber: "desc" },
    select: { versionNumber: true },
  });
  return {
    productId: product.id,
    versionId: version.id,
    versionNumber: version.versionNumber,
    nextVersionNumber: (highest?.versionNumber ?? version.versionNumber) + 1,
    snapshot: parseOfferSnapshot(version.snapshot),
  };
}

export interface OfferDraftView {
  productKey: SaasProductKey;
  baseVersionId: string;
  baseVersionNumber: number;
  nextVersionNumber: number;
  pricing: {
    stage: OfferPricingStage;
    packages: Partial<
      Record<
        SaasPackageCode,
        { monthlyCents: number; yearlyCents: number | null }
      >
    >;
  } | null;
  /** Serviços de cobrança única (029.4), por chave. */
  services: Record<
    string,
    { label: string; amountCents: number; packages: SaasPackageCode[] }
  >;
  /** Recursos extras da versão (Feature-029), por chave. */
  addons: Record<
    string,
    {
      stack: "grant" | "add";
      moduleKey: string;
      label?: string;
      metric?: string;
      amount?: number;
      /** 042.3a: unidades que o cliente pode contratar (ausente = 1). */
      maxUnits?: number;
      /** 042.3b: cobra a parte proporcional e libera na hora. */
      immediate?: boolean;
      packages: SaasPackageCode[];
      monthlyCents: number;
      yearlyCents: number | null;
    }
  >;
  /** Módulos e cotas por pacote. Só o que já existe; módulo novo não se cria aqui. */
  packages: Record<
    SaasPackageCode,
    { moduleKey: string; write: boolean; limits: LimitMap }[]
  >;
  /**
   * Módulos do catálogo do produto que nenhum pacote desta versão tem (Feature-043,
   * ex.: o SIJ em versões antigas), com a definição-modelo, para o Master
   * incluir num plano ou vender como extra.
   */
  catalogModules: { moduleKey: string; write: boolean; limits: LimitMap }[];
  /**
   * Cotas que só existem por extra (Feature-042, ex.: OABs do DJEN), para o
   * Master criar o extra "soma +1" mesmo sem a cota em nenhum pacote.
   */
  catalogMetrics: { moduleKey: string; metric: string }[];
}

/** O que a tela edita: preço e cotas da última versão publicada. Só Master. */
export async function getOfferDraft(
  productKey: SaasProductKey,
): Promise<OfferDraftView> {
  const base = await latestPublished(prisma, productKey);
  const { snapshot } = base;
  const pack = (code: SaasPackageCode) =>
    snapshot.packages[code].map((m) => ({
      moduleKey: m.key,
      write: m.write,
      limits: { ...m.limits },
    }));
  return {
    productKey,
    baseVersionId: base.versionId,
    baseVersionNumber: base.versionNumber,
    nextVersionNumber: base.nextVersionNumber,
    pricing: snapshot.pricing
      ? {
          stage: snapshot.pricing.stage,
          packages: Object.fromEntries(
            Object.entries(snapshot.pricing.packages).map(([code, price]) => [
              code,
              {
                monthlyCents: price.monthlyCents,
                yearlyCents: price.yearlyCents ?? null,
              },
            ]),
          ),
        }
      : null,
    services: Object.fromEntries(
      Object.entries(snapshot.pricing?.services ?? {}).map(([key, s]) => [
        key,
        {
          label: s.label,
          amountCents: s.amountCents,
          packages: [...s.packages],
        },
      ]),
    ),
    addons: Object.fromEntries(
      Object.entries(snapshot.pricing?.addons ?? {}).map(([key, addon]) => [
        key,
        {
          stack: addon.stack,
          moduleKey: addon.moduleKey,
          ...(addon.label ? { label: addon.label } : {}),
          ...(addon.metric ? { metric: addon.metric } : {}),
          ...(addon.amount ? { amount: addon.amount } : {}),
          ...(addon.maxUnits ? { maxUnits: addon.maxUnits } : {}),
          ...(addon.immediate ? { immediate: true } : {}),
          packages: [...addon.packages],
          monthlyCents: addon.monthlyCents,
          yearlyCents: addon.yearlyCents ?? null,
        },
      ]),
    ),
    packages: {
      free: pack("free"),
      plus: pack("plus"),
      premium: pack("premium"),
    },
    catalogMetrics: addonOnlyMetrics(productKey),
    catalogModules: catalogModuleKeys(productKey)
      .filter(
        (key) =>
          !(["free", "plus", "premium"] as const).some((code) =>
            snapshot.packages[code].some((m) => m.key === key),
          ),
      )
      .flatMap((key) => {
        const template = catalogModuleTemplate(productKey, key);
        return template
          ? [
              {
                moduleKey: template.key,
                write: template.write,
                limits: { ...template.limits },
              },
            ]
          : [];
      }),
  };
}

export interface PublishedOffer {
  versionId: string;
  versionNumber: number;
  changes: string[];
}

export async function publishNextOfferVersion(input: {
  productKey: SaasProductKey;
  actorId: string;
  baseVersionId: string;
  patch: OfferPatch;
  /** Por que a oferta mudou. Vai para a trilha. */
  reason: string;
  /** Preço comercial (`approved`). Exige `confirmCommercial: true`. */
  stage?: "internal_test" | "approved";
  confirmCommercial?: boolean;
  now?: Date;
}): Promise<PublishedOffer> {
  if (input.stage === "approved" && input.confirmCommercial !== true) {
    throw new SaasCatalogError(
      "PRICING_INVALID",
      "preço comercial exige confirmação explícita",
    );
  }
  const published = await saasTransaction(prisma, async (tx) => {
    await assertAuthorizedActor(tx, input.actorId);
    const product = await tx.saasProduct.findUnique({
      where: { key: input.productKey },
      select: { id: true },
    });
    if (!product)
      throw new SaasCatalogError("NOT_FOUND", "produto inexistente");
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`saas-offer-publish:${product.id}`})::bigint)`;

    const base = await latestPublished(tx, input.productKey);
    if (base.versionId !== input.baseVersionId) {
      throw new ConflictError(
        "Outra versão foi publicada. Recarregue a oferta e refaça a alteração.",
      );
    }

    const next = applyOfferPatch(base.snapshot, input.patch, {
      stage: input.stage,
      productKey: input.productKey,
    });
    const changes = describeOfferChanges(base.snapshot, next);
    if (changes.length === 0) {
      throw new SaasCatalogError(
        "SNAPSHOT_INVALID",
        "a versão não mudaria nada",
      );
    }

    // Módulo do catálogo incluído agora pela primeira vez (ex.: jur.sij).
    await ensureProductModules(tx, base.productId, input.productKey);
    const created = await publishOfferVersion(tx, {
      productId: base.productId,
      versionNumber: base.nextVersionNumber,
      limitsApproved: true,
      snapshot: next,
      now: input.now ?? new Date(),
    });
    return {
      versionId: created.id,
      versionNumber: base.nextVersionNumber,
      baseVersionNumber: base.versionNumber,
      changes,
    };
  });

  // Trilha depois do commit; nunca lança. Só chaves, números e o motivo.
  await logCommercialEvent({
    tenantId: AGENCY_CRM_TENANT_ID,
    space: AGENCY_CRM_SPACE,
    type: "saas.offer_published",
    message: `Oferta ${input.productKey} publicada na versão ${published.versionNumber}`,
    userId: input.actorId,
    metadata: {
      productKey: input.productKey,
      versionNumber: published.versionNumber,
      baseVersionNumber: published.baseVersionNumber,
      reason: input.reason,
      stage: input.stage ?? "inherited",
      commercialConfirmed: input.stage === "approved",
      changes: published.changes,
    },
  });
  return {
    versionId: published.versionId,
    versionNumber: published.versionNumber,
    changes: published.changes,
  };
}
