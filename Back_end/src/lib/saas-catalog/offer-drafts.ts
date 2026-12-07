/**
 * Rascunho, comparação e histórico da oferta — Feature-022.2.
 *
 * O rascunho guarda um PATCH (nunca um snapshot) sobre a versão-base, um por
 * produto, e não tem efeito em ninguém. A comparação mostra antes → depois e
 * quantas organizações ficam na versão antiga (D28: ninguém migra sozinho).
 * Publicar reusa `publishNextOfferVersion`, que revalida tudo, e só então
 * apaga o rascunho. Nenhuma versão publicada muda (D29/D30).
 */

import type { Prisma } from "@prisma/client";

import { ConflictError } from "@backend/lib/api-errors";
import { prisma } from "@backend/lib/prisma";
import { saasTransaction } from "@backend/lib/saas-billing/transaction";

import {
  latestPublished,
  publishNextOfferVersion,
  type PublishedOffer,
} from "./offer-editing";
import { applyOfferPatch, describeOfferChanges } from "./offer-patch";
import type { OfferPatch } from "./offer-patch";
import { SaasCatalogError, parseOfferSnapshot } from "./publication";
import { assertAuthorizedActor, currentSignupRelease } from "./release";
import type { OfferPricingStage, SaasProductKey } from "./types";

export interface OfferDraftInput {
  baseVersionId: string;
  patch: OfferPatch;
  stage: OfferPricingStage;
  effectiveFrom: Date | null;
  reason: string | null;
}

export interface StoredOfferDraft extends Omit<
  OfferDraftInput,
  "effectiveFrom"
> {
  effectiveFrom: string | null;
  updatedAt: string;
}

async function productIdOf(
  db: Pick<typeof prisma, "saasProduct">,
  productKey: SaasProductKey,
): Promise<string> {
  const product = await db.saasProduct.findUnique({
    where: { key: productKey },
    select: { id: true },
  });
  if (!product) throw new SaasCatalogError("NOT_FOUND", "produto inexistente");
  return product.id;
}

export async function getOfferDraftRecord(
  productKey: SaasProductKey,
): Promise<StoredOfferDraft | null> {
  const row = await prisma.saasOfferDraft.findUnique({
    where: { productId: await productIdOf(prisma, productKey) },
  });
  if (!row) return null;
  return {
    baseVersionId: row.baseVersionId,
    patch: row.patch as OfferPatch,
    stage: row.stage === "approved" ? "approved" : "internal_test",
    effectiveFrom: row.effectiveFrom?.toISOString() ?? null,
    reason: row.reason,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Salva (substitui) o rascunho do produto. Valida o patch como se publicasse. */
export async function saveOfferDraft(
  productKey: SaasProductKey,
  actorId: string,
  input: OfferDraftInput,
): Promise<void> {
  await saasTransaction(prisma, async (tx) => {
    await assertAuthorizedActor(tx, actorId);
    const base = await latestPublished(tx, productKey);
    if (base.versionId !== input.baseVersionId) {
      throw new ConflictError(
        "Outra versão foi publicada. Recarregue a oferta e refaça a alteração.",
      );
    }
    // Falha cedo: um rascunho que não publicaria nunca é guardado.
    applyOfferPatch(base.snapshot, input.patch, {
      stage: input.stage,
      productKey,
    });
    const data = {
      baseVersionId: base.versionId,
      patch: input.patch as unknown as Prisma.InputJsonValue,
      stage: input.stage,
      effectiveFrom: input.effectiveFrom,
      reason: input.reason,
      updatedByUserId: actorId,
    };
    await tx.saasOfferDraft.upsert({
      where: { productId: base.productId },
      create: { productId: base.productId, ...data },
      update: data,
    });
  });
}

export async function discardOfferDraft(
  productKey: SaasProductKey,
  actorId: string,
): Promise<boolean> {
  return saasTransaction(prisma, async (tx) => {
    await assertAuthorizedActor(tx, actorId);
    const gone = await tx.saasOfferDraft.deleteMany({
      where: { productId: await productIdOf(tx, productKey) },
    });
    return gone.count > 0;
  });
}

export interface OfferComparison {
  baseVersionNumber: number;
  nextVersionNumber: number;
  stageBefore: OfferPricingStage | null;
  stageAfter: OfferPricingStage | null;
  changes: string[];
  /** Organizações vinculadas à versão-base: ficam nela (D28). */
  organizationsOnBase: number;
  /** Assinaturas vivas na versão-base: o preço delas não muda (D29). */
  activeSubscriptionsOnBase: number;
  /** Versão que o cadastro entrega hoje (publicar não a troca). */
  signupDefaultVersionNumber: number | null;
  /** O rascunho está desatualizado: saiu outra versão depois da base. */
  stale: boolean;
}

/** Antes → depois do rascunho, sem gravar nada. */
export async function compareOfferDraft(
  productKey: SaasProductKey,
): Promise<OfferComparison | null> {
  const draft = await getOfferDraftRecord(productKey);
  if (!draft) return null;
  const latest = await latestPublished(prisma, productKey);
  const baseRow = await prisma.saasOfferVersion.findUnique({
    where: { id: draft.baseVersionId },
    select: { snapshot: true, versionNumber: true },
  });
  if (!baseRow) throw new SaasCatalogError("NOT_FOUND", "versão-base sumiu");
  const baseSnapshot = parseOfferSnapshot(baseRow.snapshot);
  const next = applyOfferPatch(baseSnapshot, draft.patch, {
    stage: draft.stage,
    productKey,
  });
  const [organizationsOnBase, activeSubscriptionsOnBase, release] =
    await Promise.all([
      prisma.saasOrganizationProduct.count({
        where: { offerVersionId: draft.baseVersionId },
      }),
      prisma.saasSubscription.count({
        where: {
          offerVersionId: draft.baseVersionId,
          status: {
            in: ["active", "past_due", "read_only", "cancel_at_period_end"],
          },
        },
      }),
      currentSignupRelease(prisma, productKey),
    ]);
  const released = release
    ? await prisma.saasOfferVersion.findUnique({
        where: { id: release.offerVersionId },
        select: { versionNumber: true },
      })
    : null;
  return {
    baseVersionNumber: baseRow.versionNumber,
    nextVersionNumber: latest.nextVersionNumber,
    stageBefore: baseSnapshot.pricing?.stage ?? null,
    stageAfter: next.pricing?.stage ?? null,
    changes: describeOfferChanges(baseSnapshot, next),
    organizationsOnBase,
    activeSubscriptionsOnBase,
    signupDefaultVersionNumber: released?.versionNumber ?? null,
    stale: latest.versionId !== draft.baseVersionId,
  };
}

/** Publica o rascunho como nova versão e o apaga. `confirmCommercial` se `approved`. */
export async function publishOfferDraft(
  productKey: SaasProductKey,
  actorId: string,
  confirmCommercial: boolean,
): Promise<PublishedOffer> {
  const draft = await getOfferDraftRecord(productKey);
  if (!draft) throw new SaasCatalogError("NOT_FOUND", "não há rascunho");
  const published = await publishNextOfferVersion({
    productKey,
    actorId,
    baseVersionId: draft.baseVersionId,
    patch: draft.patch,
    reason: draft.reason ?? "Publicação do rascunho da oferta",
    stage: draft.stage,
    confirmCommercial,
  });
  await prisma.saasOfferDraft.deleteMany({
    where: { baseVersionId: draft.baseVersionId },
  });
  return published;
}

export interface OfferVersionRow {
  versionId: string;
  versionNumber: number;
  published: boolean;
  publishedAt: string | null;
  stage: OfferPricingStage | null;
  prices: { plus: number | null; premium: number | null };
  organizations: number;
  subscriptions: number;
  signupDefault: boolean;
}

/** Histórico de versões (mais nova primeiro), com quem está em cada uma. */
export async function listOfferVersions(
  productKey: SaasProductKey,
): Promise<OfferVersionRow[]> {
  const productId = await productIdOf(prisma, productKey);
  const [versions, release] = await Promise.all([
    prisma.saasOfferVersion.findMany({
      where: { productId },
      orderBy: { versionNumber: "desc" },
      take: 50,
      select: {
        id: true,
        versionNumber: true,
        publishedAt: true,
        snapshot: true,
        _count: { select: { bindings: true, subscriptions: true } },
      },
    }),
    currentSignupRelease(prisma, productKey),
  ]);
  return versions.map((v) => {
    let pricing: ReturnType<typeof parseOfferSnapshot>["pricing"];
    try {
      pricing = parseOfferSnapshot(v.snapshot).pricing;
    } catch {
      pricing = undefined;
    }
    return {
      versionId: v.id,
      versionNumber: v.versionNumber,
      published: v.publishedAt !== null,
      publishedAt: v.publishedAt?.toISOString() ?? null,
      stage: pricing?.stage ?? null,
      prices: {
        plus: pricing?.packages.plus?.monthlyCents ?? null,
        premium: pricing?.packages.premium?.monthlyCents ?? null,
      },
      organizations: v._count.bindings,
      subscriptions: v._count.subscriptions,
      signupDefault: release?.offerVersionId === v.id,
    };
  });
}
