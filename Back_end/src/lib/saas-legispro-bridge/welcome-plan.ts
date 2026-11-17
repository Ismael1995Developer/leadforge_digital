/**
 * Plano contratado e oferta de upgrade para o e-mail de boas-vindas do LegisPro
 * (Feature-037). O LegisPro não sabe preço: a LeadForge (autoridade) calcula
 * com a oferta PÚBLICA vigente e manda pronto, junto do provision. Opcional e
 * à prova de falha: sem oferta publicada, sem origem pública ou com erro, vai
 * `null` e o e-mail sai sem o bloco — a criação do escritório nunca depende
 * disto.
 */

import type { PrismaClient } from "@prisma/client";
import { authorizedEmailOrigin } from "@backend/lib/public-origin";
import { brl } from "@backend/lib/saas-billing/format";
import { pickUpgrade } from "@backend/lib/saas-billing/upgrade-offer";
import { loadPackageLabels } from "@backend/lib/saas-catalog/package-labels";
import { getPublicOffer } from "@backend/lib/saas-catalog/public-offer";
import type {
  SaasBillingCycle,
  SaasPackageCode,
} from "@backend/lib/saas-catalog/types";

export interface WelcomePlan {
  /** Nome exibido do plano contratado. */
  label: string;
  upgrade: {
    /** Ex.: "Conheça o plano Plus" ou "Passe o Premium para o anual". */
    title: string;
    /** Ex.: "R$ 119,90/mês, a partir da próxima renovação." */
    priceLabel: string;
    highlights: string[];
    /** URL absoluta da área do assinante, com plano e ciclo marcados. */
    url: string;
    cta: string;
  } | null;
}

const PER_CYCLE: Record<SaasBillingCycle, string> = {
  monthly: "mês",
  yearly: "ano",
};

export async function legisproWelcomePlan(
  db: PrismaClient,
  input: { organizationId: string; packageCode: SaasPackageCode },
): Promise<WelcomePlan | null> {
  try {
    const labels = await loadPackageLabels(db);
    const subscription = await db.saasSubscription.findFirst({
      where: {
        organizationId: input.organizationId,
        product: { key: "erp_juridico" },
      },
      orderBy: { createdAt: "desc" },
      select: { billingCycle: true },
    });
    const cycle = (subscription?.billingCycle ?? "monthly") as SaasBillingCycle;
    const base = authorizedEmailOrigin();
    const offer = base ? await getPublicOffer(db, "erp_juridico") : null;
    const up = pickUpgrade({ offer, packageCode: input.packageCode, cycle });
    return {
      label: labels[input.packageCode] ?? input.packageCode,
      upgrade:
        up && base
          ? up.kind === "yearly"
            ? {
                title: `Passe o ${up.targetLabel} para o anual e economize ${brl(up.savingsCents ?? 0)}`,
                priceLabel: `${brl(up.priceCents)}/ano, a partir da próxima renovação.`,
                highlights: [],
                url: `${base}${up.path}`,
                cta: "Mudar para o anual",
              }
            : {
                title: `Conheça o plano ${up.targetLabel}`,
                priceLabel: `${brl(up.priceCents)}/${PER_CYCLE[up.cycle]}, a partir da próxima renovação.`,
                highlights: up.highlights,
                url: `${base}${up.path}`,
                cta: `Quero o ${up.targetLabel}`,
              }
          : null,
    };
  } catch {
    return null;
  }
}
