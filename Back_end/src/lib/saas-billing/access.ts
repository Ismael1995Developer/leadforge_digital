/**
 * Acesso do produto da organização (Feature-048.5), por produto:
 *
 * - `suspended_refund`: houve reembolso e a organização não contratou de novo.
 *   O login mostra "conta suspensa"; nada é apagado e contratar de novo reativa.
 * - `awaiting_payment` (só LegisPro, D1): o escritório nasceu SEM período de
 *   teste (política desligada) e ainda não pagou. O pacote Free não opera
 *   sozinho; a pessoa é levada a concluir a contratação. Só vale para quem
 *   nasceu sem trial: escritório antigo, cujo teste de 90 dias já acabou,
 *   continua como estava.
 * - `active`: todo o resto (a régua de atraso, o só-leitura e a suspensão por
 *   inadimplência seguem nos módulos e na máquina de estados, não aqui).
 *
 * Isenção (pacote concedido sem cobrança) sempre vale como ativa: quem isenta
 * decidiu que o cliente usa. A decisão é do servidor; a tela só mostra.
 */

import type { PrismaClient } from "@prisma/client";
import { PAID_STATUSES } from "./state-machine";

export const PRODUCT_ACCESS = [
  "active",
  "awaiting_payment",
  "suspended_refund",
] as const;
export type ProductAccess = (typeof PRODUCT_ACCESS)[number];

export interface AccessFacts {
  productKey: string;
  /** Pacote concedido sem cobrança, ainda em vigor. */
  exempt: boolean;
  /** Existe assinatura em estado de quem já pagou (inclui atraso e cancelamento agendado). */
  hasLivePaid: boolean;
  /** Existe assinatura reembolsada. */
  hasRefunded: boolean;
  /** O escritório foi provisionado com o trial desligado. */
  provisionedWithoutTrial: boolean;
  /** Algum pagamento já foi confirmado nesta organização e produto. */
  everPaid: boolean;
  /** Dentro da janela de um trial concedido. */
  trialApplies: boolean;
}

export function productAccess(facts: AccessFacts): ProductAccess {
  if (facts.exempt) return "active";
  if (facts.hasLivePaid) return "active";
  if (facts.hasRefunded) return "suspended_refund";
  if (
    facts.productKey === "erp_juridico" &&
    facts.provisionedWithoutTrial &&
    !facts.trialApplies &&
    !facts.everPaid
  ) {
    return "awaiting_payment";
  }
  return "active";
}

type Db = Pick<
  PrismaClient,
  | "saasSubscription"
  | "saasCharge"
  | "saasPackageAssignment"
  | "saasGrantEvent"
  | "saasPromotionGrant"
>;

export async function loadProductAccess(
  db: Db,
  organizationId: string,
  productKey: string,
  now: Date = new Date(),
): Promise<ProductAccess> {
  const product = { key: productKey };
  const [live, refunded, charges, exemptions, noTrial, trial] =
    await Promise.all([
      db.saasSubscription.count({
        where: {
          organizationId,
          product,
          status: { in: [...PAID_STATUSES] },
        },
      }),
      db.saasSubscription.count({
        where: { organizationId, product, status: "refunded" },
      }),
      db.saasCharge.count({
        where: {
          organizationId,
          subscription: { product },
          paidAt: { not: null },
        },
      }),
      db.saasPackageAssignment.count({
        where: {
          organizationId,
          product,
          simulated: true,
          OR: [{ periodEndsAt: null }, { periodEndsAt: { gt: now } }],
        },
      }),
      db.saasGrantEvent.count({
        where: {
          organizationId,
          product,
          kind: "free_organization_provisioned",
          payload: { path: ["trial"], equals: false },
        },
      }),
      db.saasPromotionGrant.count({
        where: {
          organizationId,
          product,
          startsAt: { lte: now },
          endsAt: { gt: now },
        },
      }),
    ]);
  return productAccess({
    productKey,
    exempt: exemptions > 0,
    hasLivePaid: live > 0,
    hasRefunded: refunded > 0,
    provisionedWithoutTrial: noTrial > 0,
    everPaid: charges > 0,
    trialApplies: trial > 0,
  });
}
