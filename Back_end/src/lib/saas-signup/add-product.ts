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
import {
  TrialUnavailableError,
  trialClaimGateForUser,
  trialDecision,
} from "./trial-claim-store";

const PRODUCT_KEY = "erp_juridico" as const;

export const NO_RELEASE_MESSAGE =
  "Ainda não há uma versão publicada para criar a organização. Nada foi concedido.";

/** Neutra: não diz o motivo técnico. Nada foi gravado. */
export const ADD_TRIAL_UNAVAILABLE_MESSAGE =
  "O teste grátis do LegisPro está temporariamente indisponível. Nada foi alterado. Tente de novo mais tarde.";

export interface AddLegisproResult {
  /** false = já estava vinculado: nada foi gravado. */
  created: boolean;
  organizationId: string;
  /**
   * Feature-076.3: vinculado SEM teste porque o titular já tinha usado o teste
   * do LegisPro (e-mail canônico ou identidade vinculada).
   */
  trialAlreadyUsed: boolean;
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
        if (bound) return { created: false, trialAlreadyUsed: false };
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
      const policyDays = effectiveTrialDays(
        policy,
        promotion?.durationDays ?? 0,
      );
      // Feature-076.3: o titular que já usou o teste do LegisPro recebe o
      // produto sem teste (mesmo caminho do teste desligado). Com o registro
      // indisponível (sem segredo ou sem backfill), NADA é gravado: vincular
      // sem teste agora tiraria de vez o teste de quem tem direito; a pessoa
      // tenta de novo depois. Lock do produto até o commit.
      const trialClaims =
        policyDays > 0 && product
          ? await trialClaimGateForUser(tx, userId)
          : null;
      const decision =
        trialClaims && product
          ? await trialDecision(tx, product.id, trialClaims, now)
          : "grant";
      if (decision === "unavailable") {
        throw new TrialUnavailableError(ADD_TRIAL_UNAVAILABLE_MESSAGE);
      }
      const trialAlreadyUsed = decision === "already_used";
      const trialDays = trialAlreadyUsed ? 0 : policyDays;
      const endsAt = new Date(now.getTime() + trialDays * PROMOTION_DAY_MS);
      if (trialDays > 0) assertTrialWindow(now, endsAt, trialDays);

      await bindOrganizationProduct(tx, {
        scope: holder.scope,
        productKey: PRODUCT_KEY,
        offerVersionId: release.offerVersionId,
      });
      if (trialDays > 0 && trialClaims) {
        await grantInitialPromotion(tx, {
          scope: holder.scope,
          productKey: PRODUCT_KEY,
          startsAt: now,
          endsAt,
          allowShorter: true,
          trialClaims,
        });
      }
      return { created: true, trialAlreadyUsed };
    });

  let outcome: { created: boolean; trialAlreadyUsed: boolean };
  try {
    outcome = await attempt();
  } catch (error) {
    // Duplo clique: a outra requisição já vinculou. Idempotente.
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return {
        created: false,
        organizationId: holder.organizationId,
        trialAlreadyUsed: false,
      };
    }
    throw error;
  }

  if (outcome.created) notifyLegisproAfterProvision(holder.organizationId);
  return { ...outcome, organizationId: holder.organizationId };
}
