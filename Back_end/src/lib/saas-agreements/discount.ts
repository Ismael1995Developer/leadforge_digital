/**
 * Desconto do convênio na cobrança (Feature-078). Uma leitura só, usada pela
 * PRÉVIA e pela cobrança real (`saas-billing/adjustments.ts`): as duas nunca
 * divergem. Não grava nada.
 *
 * Vale quando a adesão da organização está aprovada e ligada e o convênio não
 * foi encerrado. Percentual, duração e planos saem das condições CONGELADAS na
 * adesão (`terms`), nunca do cadastro atual nem do cupom vivo.
 */

import type { Prisma } from "@prisma/client";

import {
  agreementChargesLeft,
  agreementDiscountCents,
  cycleMonths,
  parseTerms,
} from "./rules";

type Db = Pick<
  Prisma.TransactionClient,
  "saasPartnerAgreementRedemption" | "saasCouponRedemption"
>;

export interface AgreementDiscount {
  couponId: string;
  code: string;
  discountCents: number;
  /** Cobranças com desconto a partir da próxima; `null` = sem prazo. */
  chargesLeft: number | null;
}

export async function loadAgreementDiscount(
  db: Db,
  input: {
    organizationId: string;
    productKey: string;
    packageCode: string;
    billingCycle: string;
    baseCents: number;
  },
): Promise<AgreementDiscount | null> {
  const joined = await db.saasPartnerAgreementRedemption.findFirst({
    where: {
      organizationId: input.organizationId,
      product: { key: input.productKey },
      status: "approved",
      benefitActive: true,
      agreement: { status: { not: "ENDED" }, couponId: { not: null } },
    },
    select: {
      terms: true,
      agreement: { select: { code: true, couponId: true } },
    },
  });
  if (!joined?.agreement.couponId) return null;

  // Meses já usados em TODAS as assinaturas da organização: cancelar e
  // assinar de novo não recomeça a contagem.
  const used = await db.saasCouponRedemption.findMany({
    where: {
      couponId: joined.agreement.couponId,
      organizationId: input.organizationId,
    },
    select: {
      cyclesUsed: true,
      subscription: { select: { billingCycle: true } },
    },
  });
  const usedMonths = used.reduce(
    (sum, r) => sum + r.cyclesUsed * cycleMonths(r.subscription.billingCycle),
    0,
  );
  const terms = parseTerms(joined.terms);
  const discountCents = agreementDiscountCents(terms, {
    packageCode: input.packageCode,
    billingCycle: input.billingCycle,
    baseCents: input.baseCents,
    usedMonths,
  });
  return discountCents > 0
    ? {
        couponId: joined.agreement.couponId,
        code: joined.agreement.code,
        discountCents,
        chargesLeft: agreementChargesLeft(
          terms,
          input.billingCycle,
          usedMonths,
        ),
      }
    : null;
}
