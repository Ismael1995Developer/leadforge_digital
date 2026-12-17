/**
 * Liga e desliga o cadastro Free de um produto pelo painel — Feature-019.4.
 *
 * "Ligar" libera a última versão PUBLICADA para o canal `signup_default`;
 * "desligar" retira a liberação. É só o cadastro novo: organizações Free que
 * já existem seguem como estão. A chave-mestra continua sendo
 * `SAAS_PUBLIC_SIGNUP` no servidor (`saas-signup/access.ts`): esta tela nunca
 * a altera, só mostra o estado dela.
 *
 * Reusa `releaseSignupVersion` / `withdrawSignupRelease` (Master humano com 2FA,
 * motivo escrito, versão publicada e sem preço comercial) e é mais estreita que
 * a rota Next `liberacoes`, que segue fechada em produção e cobre também o
 * canal de migração. Idempotente: ligar duas vezes a mesma versão, ou desligar
 * quando já está desligado, não grava linha nova.
 */

import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import { TooManyRequestsError } from "@backend/lib/api-errors";
import { consumeSharedRateLimit } from "@backend/lib/rate-limit-store";
import { prisma } from "@backend/lib/prisma";
import { saasTransaction } from "@backend/lib/saas-billing/transaction";
import { publicSignupEnabled } from "@backend/lib/saas-signup/access";
import {
  AGENCY_CRM_SPACE,
  AGENCY_CRM_TENANT_ID,
} from "@backend/lib/saas-crm/agency";

import { SaasCatalogError } from "./publication";
import {
  MIGRATION_TARGET_CHANNEL,
  currentMigrationTarget,
  currentSignupRelease,
  releaseSignupVersion,
  withdrawSignupRelease,
} from "./release";
import type { SaasProductKey } from "./types";

export interface SignupAccessView {
  productKey: SaasProductKey;
  /** `SAAS_PUBLIC_SIGNUP` ligada no servidor (chave-mestra; a tela não muda). */
  serverEnabled: boolean;
  /** Há versão liberada para o cadastro agora. */
  released: boolean;
  releasedVersionNumber: number | null;
  releasedAt: string | null;
  /** Última versão publicada: a que "ligar" libera. Null = nada a liberar. */
  latestVersionNumber: number | null;
  /** Etapa do preço da última versão: `approved` exige confirmar ao ligar. */
  latestStage: "internal_test" | "approved" | null;
}

type Db = Pick<typeof prisma, "saasProduct" | "saasOfferVersion"> &
  Parameters<typeof currentSignupRelease>[0];

async function latestPublished(db: Db, productKey: SaasProductKey) {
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
  return { productId: product.id, version };
}

function stageOf(snapshot: unknown): "internal_test" | "approved" | null {
  const stage = (snapshot as { pricing?: { stage?: unknown } } | null)?.pricing
    ?.stage;
  return stage === "approved" || stage === "internal_test" ? stage : null;
}

export async function getSignupAccess(
  db: Db,
  productKey: SaasProductKey,
): Promise<SignupAccessView> {
  const { version } = await latestPublished(db, productKey);
  const current = await currentSignupRelease(db, productKey);
  const released = current
    ? await db.saasOfferVersion.findUnique({
        where: { id: current.offerVersionId },
        select: { versionNumber: true },
      })
    : null;
  return {
    productKey,
    serverEnabled: publicSignupEnabled(),
    released: current !== null,
    releasedVersionNumber: released?.versionNumber ?? null,
    releasedAt: current?.releasedAt.toISOString() ?? null,
    latestVersionNumber: version?.versionNumber ?? null,
    latestStage: stageOf(version?.snapshot),
  };
}

export async function setSignupAccess(input: {
  productKey: SaasProductKey;
  actorId: string;
  action: "enable" | "disable";
  reason: string;
  /** Obrigatória quando a versão a liberar tem preço comercial. */
  confirmCommercial?: boolean;
  /** Vigência futura (P-5): até lá vale a liberação anterior. */
  effectiveFrom?: Date | null;
}): Promise<{ changed: boolean; view: SignupAccessView }> {
  const allowed = await consumeSharedRateLimit(
    `saas-signup-access:${input.actorId}`,
    10,
    60_000,
  );
  if (!allowed.ok) throw new TooManyRequestsError();

  const changed = await saasTransaction(prisma, async (tx) => {
    const { productId, version } = await latestPublished(tx, input.productKey);
    // Um alterador por produto por vez: duplo clique e dois Masters convergem.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`saas-signup-access:${productId}`})::bigint)`;
    const current = await currentSignupRelease(tx, input.productKey);

    if (input.action === "enable") {
      if (!version) {
        throw new SaasCatalogError(
          "NOT_FOUND",
          "produto sem versão publicada para liberar",
        );
      }
      const release = {
        productKey: input.productKey,
        offerVersionId: version.id,
        actorUserId: input.actorId,
        reason: input.reason,
        confirmCommercial: input.confirmCommercial,
        effectiveFrom: input.effectiveFrom,
      };
      let changed = false;
      if (current?.offerVersionId !== version.id) {
        await releaseSignupVersion(tx, release);
        changed = true;
      }
      // Feature-075.3: a versão liberada para quem chega é também o destino de
      // quem já assina. A hora desta liberação começa o ano de preço travado
      // (`saas-billing/price-lock.ts`); ninguém muda antes de 12 meses.
      const target = await currentMigrationTarget(tx, input.productKey);
      if (target?.offerVersionId !== version.id) {
        await releaseSignupVersion(tx, {
          ...release,
          channel: MIGRATION_TARGET_CHANNEL,
        });
        changed = true;
      }
      return changed;
    }

    if (!current) return false;
    await withdrawSignupRelease(tx, {
      productKey: input.productKey,
      actorUserId: input.actorId,
      reason: input.reason,
    });
    return true;
  });

  const view = await getSignupAccess(prisma, input.productKey);
  if (changed) {
    // Trilha depois do commit; nunca lança. Só chaves, número e motivo.
    await logCommercialEvent({
      tenantId: AGENCY_CRM_TENANT_ID,
      space: AGENCY_CRM_SPACE,
      type: "saas.signup_access_changed",
      message: `Cadastro Free de ${input.productKey}: ${
        input.action === "enable" ? "ligado" : "desligado"
      }`,
      userId: input.actorId,
      metadata: {
        productKey: input.productKey,
        action: input.action,
        versionNumber: view.releasedVersionNumber,
        reason: input.reason,
      },
    });
  }
  return { changed, view };
}
