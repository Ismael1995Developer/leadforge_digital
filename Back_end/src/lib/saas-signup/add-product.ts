/**
 * Feature-032.3 — "Adicionar Legispro" a uma organização que já existe.
 *
 * Só o titular (resolveHolder). NÃO cria organização, tenant nem vínculo de
 * usuário e não passa por `completeFreeSignup`: apenas vincula o produto à
 * versão liberada hoje e concede o trial da própria versão. Sem liberação
 * vigente, nada é gravado. Repetir é idempotente (sem segundo trial).
 */
import { Prisma } from "@prisma/client";

import { prisma } from "@backend/lib/prisma";
import {
  bindOrganizationProduct,
  grantInitialPromotion,
} from "@backend/lib/saas-catalog/repository";
import {
  parseOfferSnapshot,
  PROMOTION_DAY_MS,
  assertTrialWindow,
} from "@backend/lib/saas-catalog/publication";
import {
  effectiveTrialDays,
  resolveTrialPolicy,
} from "@backend/lib/saas-catalog/trial-policy";
import { currentSignupRelease } from "@backend/lib/saas-catalog/release";
import { resolveHolder } from "@backend/lib/saas-billing/holder";
import { saasTransaction } from "@backend/lib/saas-billing/transaction";
import { notifyLegisproAfterProvision } from "@backend/lib/saas-legispro-bridge/after-provision";

import { SignupFlowError } from "./errors";

const PRODUCT_KEY = "erp_juridico" as const;

export const NO_RELEASE_MESSAGE =
  "Ainda não há uma versão publicada para criar a organização. Nada foi concedido.";

export interface AddLegisproResult {
  /** false = já estava vinculado: nada foi gravado. */
  created: boolean;
  organizationId: string;
}

export async function addLegisproToOrganization(
  userId: string,
  options: { now?: Date } = {},
): Promise<AddLegisproResult> {
  const now = options.now ?? new Date();
  const holder = await resolveHolder(userId, { requireTwoFactor: false });

  const attempt = () =>
    saasTransaction(prisma, async (tx) => {
      const product = await tx.saasProduct.findUnique({
        where: { key: PRODUCT_KEY },
        select: { id: true },
      });
      if (product) {
        const bound = await tx.saasOrganizationProduct.findFirst({
          where: {
            organizationId: holder.organizationId,
            productId: product.id,
          },
          select: { id: true },
        });
        if (bound) return false;
      }
      const release = await currentSignupRelease(tx, PRODUCT_KEY, now);
      if (!release) throw new SignupFlowError(409, NO_RELEASE_MESSAGE);

      const version = await tx.saasOfferVersion.findUniqueOrThrow({
        where: { id: release.offerVersionId },
        select: { snapshot: true },
      });
      const promotion = parseOfferSnapshot(version.snapshot).promotion;
      // Política do produto (048.2): decide SE há trial e QUANTOS dias.
      const policy = product
        ? await resolveTrialPolicy(tx, product.id, now)
        : { enabled: true, durationDays: null, source: "default" as const };
      if (policy.enabled && !promotion) {
        throw new SignupFlowError(
          409,
          "A versão publicada ainda não está pronta para criar a organização. Nada foi concedido.",
        );
      }
      const trialDays = effectiveTrialDays(
        policy,
        promotion?.durationDays ?? 0,
      );
      const endsAt = new Date(now.getTime() + trialDays * PROMOTION_DAY_MS);
      if (trialDays > 0) assertTrialWindow(now, endsAt, trialDays);

      await bindOrganizationProduct(tx, {
        scope: holder.scope,
        productKey: PRODUCT_KEY,
        offerVersionId: release.offerVersionId,
      });
      if (trialDays > 0) {
        await grantInitialPromotion(tx, {
          scope: holder.scope,
          productKey: PRODUCT_KEY,
          startsAt: now,
          endsAt,
          allowShorter: true,
        });
      }
      return true;
    });

  let created: boolean;
  try {
    created = await attempt();
  } catch (error) {
    // Duplo clique: a outra requisição já vinculou. Idempotente.
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return { created: false, organizationId: holder.organizationId };
    }
    throw error;
  }

  if (created) notifyLegisproAfterProvision(holder.organizationId);
  return { created, organizationId: holder.organizationId };
}
