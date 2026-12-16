/**
 * Leitura de plano, cobrança e extras para a tela do Legispro (Feature-041).
 *
 * Projeção MÍNIMA para a rota de máquina: nada de link ou QR de pagamento,
 * tentativa, e-mail ou chave interna (`getStatus` do titular carrega tudo isso
 * e por isso não é reaproveitado aqui). A organização já vem validada
 * (`legisproOrganizationForSlug`), nunca do corpo. Só lê: não grava nada.
 */
import type { PrismaClient } from "@prisma/client";

import { loadPackageLabels } from "@backend/lib/saas-catalog/package-labels";
import { parseOfferSnapshot } from "@backend/lib/saas-catalog/publication";
import {
  toPublicOffer,
  type PublicOffer,
} from "@backend/lib/saas-catalog/public-offer";
import type {
  SaasBillingCycle,
  SaasPackageCode,
} from "@backend/lib/saas-catalog/types";
import { pickUpgrade } from "@backend/lib/saas-billing/upgrade-offer";

import { LEGISPRO_PRODUCT_KEY } from "./organization";

/** Quantas cobranças a tela mostra (decisão do dono, 2026-11-17). */
export const PLAN_VIEW_INVOICES = 3;

/** Extras que ainda valem ou vão valer; `ended` e `cancelled` ficam de fora. */
const LIVE_ADDON_STATUSES: ReadonlySet<string> = new Set([
  "scheduled",
  "active",
  "removal_scheduled",
]);

export interface LegisproPlanView {
  /** `null` = o escritório ainda não tem assinatura (só o plano gratuito). */
  subscription: {
    packageCode: SaasPackageCode;
    packageLabel: string;
    billingCycle: SaasBillingCycle;
    status: string;
    currentPeriodEnd: string | null;
    pendingPackageLabel: string | null;
  } | null;
  /** Complementos vivos (nome e situação). */
  addons: { label: string; status: string }[];
  /** Próxima cobrança em aberto, se houver. */
  nextCharge: { amountCents: number; dueAt: string } | null;
  invoices: {
    id: string;
    status: string;
    amountCents: number;
    currency: string;
    dueAt: string;
    periodStart: string;
    periodEnd: string;
    paidAt: string | null;
  }[];
}

/** Oferta vinculada à organização (a mesma versão que ela contratou). */
async function organizationOffer(
  db: PrismaClient,
  organizationId: string,
): Promise<PublicOffer | null> {
  const binding = await db.saasOrganizationProduct.findFirst({
    where: { organizationId, product: { key: LEGISPRO_PRODUCT_KEY } },
    include: { offerVersion: true },
  });
  if (!binding?.offerVersion.publishedAt) return null;
  return toPublicOffer(
    LEGISPRO_PRODUCT_KEY,
    binding.offerVersion.versionNumber,
    parseOfferSnapshot(binding.offerVersion.snapshot),
    await loadPackageLabels(db),
  );
}

export async function loadLegisproPlanView(
  db: PrismaClient,
  organizationId: string,
): Promise<LegisproPlanView> {
  const [subscription, labels] = await Promise.all([
    db.saasSubscription.findFirst({
      where: { organizationId, product: { key: LEGISPRO_PRODUCT_KEY } },
      orderBy: { createdAt: "desc" },
      include: {
        addons: { orderBy: { createdAt: "asc" } },
        charges: {
          orderBy: { periodStart: "desc" },
          take: PLAN_VIEW_INVOICES,
        },
      },
    }),
    loadPackageLabels(db),
  ]);
  if (!subscription) {
    return { subscription: null, addons: [], nextCharge: null, invoices: [] };
  }
  const offer = await organizationOffer(db, organizationId);
  const addonLabel = (key: string) =>
    offer?.addons.find((a) => a.key === key)?.label ?? key;
  const open = subscription.charges.find((c) => c.status === "open");
  return {
    subscription: {
      packageCode: subscription.packageCode,
      packageLabel: labels[subscription.packageCode],
      billingCycle: subscription.billingCycle,
      status: subscription.status,
      currentPeriodEnd: subscription.currentPeriodEnd?.toISOString() ?? null,
      pendingPackageLabel: subscription.pendingPackageCode
        ? labels[subscription.pendingPackageCode]
        : null,
    },
    addons: subscription.addons
      .filter((a) => LIVE_ADDON_STATUSES.has(a.status))
      .map((a) => ({ label: addonLabel(a.addonKey), status: a.status })),
    nextCharge: open
      ? { amountCents: open.amountCents, dueAt: open.dueAt.toISOString() }
      : null,
    invoices: subscription.charges.map((c) => ({
      id: c.id,
      status: c.status,
      amountCents: c.amountCents,
      currency: c.currency,
      dueAt: c.dueAt.toISOString(),
      periodStart: c.periodStart.toISOString(),
      periodEnd: c.periodEnd.toISOString(),
      paidAt: c.paidAt?.toISOString() ?? null,
    })),
  };
}

export interface LegisproExtrasView {
  /** Próximo plano (ou ciclo anual), com preço do Master; `null` se não há. */
  upgrade: {
    kind: "package" | "yearly";
    targetLabel: string;
    cycle: SaasBillingCycle;
    priceCents: number;
    savingsCents: number | null;
    highlights: string[];
    /** Caminho na LeadForge; o Legispro junta com a origem que já conhece. */
    path: string;
  } | null;
  /** Recursos extras recorrentes compatíveis com o plano atual. */
  addons: {
    key: string;
    label: string;
    summary: string | null;
    monthlyCents: number;
    yearlyCents: number | null;
  }[];
  /** Serviços de pagamento único compatíveis com o plano atual. */
  services: { key: string; label: string; amountCents: number }[];
  /**
   * Preço de cada plano NA VERSÃO DO ESCRITÓRIO, a mesma da cotação e da
   * cobrança. A oferta pública é a do cadastro novo e muda quando o dono
   * libera outra versão; sem isto, o LegisPro mostrava um preço e a
   * LeadForge cobrava outro.
   */
  plans: {
    code: SaasPackageCode;
    monthlyCents: number | null;
    yearlyCents: number | null;
  }[];
}

export async function loadLegisproExtrasView(
  db: PrismaClient,
  organizationId: string,
): Promise<LegisproExtrasView> {
  const [offer, subscription] = await Promise.all([
    organizationOffer(db, organizationId),
    db.saasSubscription.findFirst({
      where: { organizationId, product: { key: LEGISPRO_PRODUCT_KEY } },
      orderBy: { createdAt: "desc" },
      select: { packageCode: true, billingCycle: true },
    }),
  ]);
  const packageCode: SaasPackageCode = subscription?.packageCode ?? "free";
  const cycle: SaasBillingCycle = subscription?.billingCycle ?? "monthly";
  if (!offer) return { upgrade: null, addons: [], services: [], plans: [] };
  const upgrade = pickUpgrade({ offer, packageCode, cycle });
  return {
    upgrade: upgrade
      ? {
          kind: upgrade.kind,
          targetLabel: upgrade.targetLabel,
          cycle: upgrade.cycle,
          priceCents: upgrade.priceCents,
          savingsCents: upgrade.savingsCents,
          highlights: upgrade.highlights,
          path: upgrade.path,
        }
      : null,
    // Feature-074.9: extra fora de venda não é oferecido para contratar.
    addons: offer.addons
      .filter((a) => a.onSale !== false && a.packages.includes(packageCode))
      .map(({ key, label, summary, monthlyCents, yearlyCents }) => ({
        key,
        label,
        summary,
        monthlyCents,
        yearlyCents,
      })),
    services: offer.services
      .filter((s) => s.packages.includes(packageCode))
      .map(({ key, label, amountCents }) => ({ key, label, amountCents })),
    plans: offer.packages.map(({ code, monthlyCents, yearlyCents }) => ({
      code,
      monthlyCents,
      yearlyCents,
    })),
  };
}
