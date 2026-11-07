/**
 * Consentimento do titular à transição de versão com preço maior (D29).
 *
 * A transição nasce `proposed` quando o preço da próxima cobrança sobe. Só o
 * titular da organização, com e-mail verificado e 2FA, aceita: ele devolve o
 * hash do plano que viu e os termos vigentes, e o servidor REFAZ o plano e
 * compara. Se qualquer coisa mudou (preço, período, bloqueio, promoção), o
 * aceite é recusado e a proposta precisa ser refeita. Aceitar só agenda; nada
 * troca de versão aqui.
 */

import { timingSafeEqual } from "node:crypto";
import { prisma } from "@backend/lib/prisma";
import type { SaasProductKey } from "../saas-catalog/types";
import { assertEnabled, limit } from "./change-service";
import { resolveHolder } from "./holder";
import type { SaasBillingMode } from "./mode";
import { SUBSCRIPTION_TERMS_VERSION } from "./quote";
import { SaasBillingError } from "./types";
import { acceptTransitionSchema } from "./validation";
import {
  expireStaleProposals,
  lockOrganization,
  planFor,
} from "./version-transition";
import { saasTransaction } from "./transaction";

function sameHash(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function acceptTransitionConsent(
  userId: string,
  rawBody: unknown,
  context: { now: Date; mode?: SaasBillingMode },
) {
  assertEnabled(context.mode);
  const body = acceptTransitionSchema.parse(rawBody);
  const holder = await resolveHolder(userId, { requireTwoFactor: true });
  await limit(`saas-transition-consent:${userId}`, 10);
  if (body.consent.termsVersion !== SUBSCRIPTION_TERMS_VERSION) {
    throw new SaasBillingError(
      "TERMS_NOT_ACCEPTED",
      "os termos aceitos não são os vigentes",
    );
  }
  // A transição precisa ser da organização do titular; outra some como inexistente.
  const found = await prisma.saasVersionTransition.findFirst({
    where: { id: body.transitionId, organizationId: holder.organizationId },
    include: { product: { select: { key: true } } },
  });
  if (!found) {
    throw new SaasBillingError("TRANSITION_NOT_FOUND", "transição inexistente");
  }
  const productKey = found.product.key as SaasProductKey;

  const outcome = await saasTransaction(prisma, async (tx) => {
    await lockOrganization(
      tx,
      found.organizationId,
      productKey,
      found.productId,
    );
    const current = await tx.saasVersionTransition.findUniqueOrThrow({
      where: { id: found.id },
    });
    if (
      current.status === "scheduled" &&
      current.consentUserId === userId &&
      current.consentQuoteHash === body.quote.hash
    ) {
      return { accepted: true as const, replay: true, status: current.status };
    }
    if (current.status === "scheduled" && !current.requiresConsent) {
      throw new SaasBillingError(
        "TRANSITION_CONSENT_NOT_REQUIRED",
        "esta transição não exige consentimento",
      );
    }
    if (current.status !== "proposed") {
      throw new SaasBillingError(
        "TRANSITION_NOT_LIVE",
        "a proposta não está pendente",
      );
    }
    if (
      !current.proposalExpiresAt ||
      context.now.getTime() >= current.proposalExpiresAt.getTime()
    ) {
      // O vencimento é registrado (e a vaga liberada) ANTES de recusar: lançar
      // aqui desfaria a gravação, então a recusa sai depois do commit.
      await expireStaleProposals(tx, {
        organizationId: found.organizationId,
        productId: found.productId,
        now: context.now,
      });
      return { expired: true as const };
    }
    if (!sameHash(current.quoteHash, body.quote.hash)) {
      throw new SaasBillingError(
        "TRANSITION_STALE",
        "o plano apresentado não é o da proposta",
      );
    }
    // Refaz o plano agora: o que o titular aceita é o que vale hoje.
    const fresh = await planFor(tx, {
      organizationId: found.organizationId,
      productKey,
      now: context.now,
    });
    if (!fresh.plan.canSchedule || fresh.toVersionId !== current.toVersionId) {
      throw new SaasBillingError(
        "TRANSITION_BLOCKED",
        "a transição deixou de ser possível",
        { blockers: fresh.plan.blockers },
      );
    }
    if (!sameHash(fresh.plan.quoteHash, current.quoteHash)) {
      throw new SaasBillingError(
        "TRANSITION_STALE",
        "o plano mudou desde a proposta; peça uma nova",
      );
    }
    await tx.saasVersionTransition.update({
      where: { id: current.id },
      data: {
        status: "scheduled",
        consentUserId: userId,
        consentAt: context.now,
        consentQuoteHash: current.quoteHash,
        consentMeta: {
          termsVersion: body.consent.termsVersion,
          priceCurrentCents: fresh.plan.price?.currentCents ?? null,
          priceNextCents: fresh.plan.price?.nextCents ?? null,
        },
      },
    });
    return { accepted: true as const, replay: false, status: "scheduled" };
  });
  if ("expired" in outcome) {
    throw new SaasBillingError("TRANSITION_EXPIRED", "a proposta venceu");
  }
  return outcome;
}
