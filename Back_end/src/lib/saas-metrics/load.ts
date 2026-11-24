/**
 * Lê as fontes do SaaS e entrega as métricas (Feature-020.2). Só leitura, só
 * Master (a borda exige). Não grava nada e não cria fonte nova: usa
 * `SaasSubscription`, `SaasBillingEvent`, `SaasCharge` e as concessões
 * simuladas (`SaasPackageAssignment`), com o preço congelado na versão da
 * oferta de cada contrato.
 */

import type { SaasPackageCode } from "../saas-catalog/types";
import type { PrismaClient } from "@prisma/client";
import { parseOfferSnapshot } from "@backend/lib/saas-catalog/publication";

import { contractsFromAssignments, type AssignmentRow } from "./assignments";
import { computeSaasMetrics } from "./compute";
import type { SaasMetrics, SaasMetricsContract } from "./types";

const PAID = new Set(["free", "plus", "premium"]);
const READ_LIMIT = 5000;

/** Valor mensal do pacote na versão congelada; anual vira ÷ 12. */
function monthlyOf(
  snapshot: unknown,
  packageCode: SaasPackageCode,
  cycle: "monthly" | "yearly" = "monthly",
): number | null {
  try {
    const price = parseOfferSnapshot(snapshot).pricing?.packages[packageCode];
    if (!price) return null;
    if (cycle === "yearly") {
      return price.yearlyCents ? Math.round(price.yearlyCents / 12) : null;
    }
    return price.monthlyCents;
  } catch {
    return null; // versão que o resolvedor não entende: sem preço, não inventa
  }
}

export async function loadSaasMetrics(
  db: PrismaClient,
  now: Date = new Date(),
): Promise<SaasMetrics> {
  const subscriptions = await db.saasSubscription.findMany({
    where: { status: { notIn: ["pending_payment", "abandoned"] } },
    take: READ_LIMIT,
    select: {
      id: true,
      organizationId: true,
      packageCode: true,
      billingCycle: true,
      status: true,
      createdAt: true,
      organization: { select: { name: true } },
      offerVersion: { select: { snapshot: true } },
      events: {
        where: { toStatus: { in: ["active", "ended", "refunded"] } },
        orderBy: { createdAt: "asc" },
        select: { toStatus: true, createdAt: true },
      },
    },
  });

  const realOrgProducts = new Set<string>();
  const real: SaasMetricsContract[] = [];
  for (const sub of subscriptions) {
    if (!PAID.has(sub.packageCode)) continue;
    const packageCode = sub.packageCode as SaasPackageCode;
    realOrgProducts.add(sub.organizationId);
    const activated = sub.events.find((e) => e.toStatus === "active");
    const ending = [...sub.events]
      .reverse()
      .find((e) => e.toStatus === "ended" || e.toStatus === "refunded");
    const over = sub.status === "ended" || sub.status === "refunded";
    real.push({
      id: sub.id,
      organizationId: sub.organizationId,
      organizationName: sub.organization.name,
      packageCode,
      monthlyCents: monthlyOf(
        sub.offerVersion.snapshot,
        packageCode,
        sub.billingCycle,
      ),
      status: over ? "ended" : (sub.status as SaasMetricsContract["status"]),
      startedAt: activated?.createdAt ?? sub.createdAt,
      endedAt: over ? (ending?.createdAt ?? sub.createdAt) : null,
      simulated: false,
    });
  }

  const assignments = await db.saasPackageAssignment.findMany({
    where: { simulated: true },
    take: READ_LIMIT,
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      organizationId: true,
      productId: true,
      packageCode: true,
      standing: true,
      periodEndsAt: true,
      createdAt: true,
      reason: true,
      organization: { select: { name: true } },
      offerVersion: { select: { snapshot: true } },
    },
  });
  const rows: AssignmentRow[] = assignments.flatMap((a) => {
    if (!PAID.has(a.packageCode)) return [];
    // Feature-048.8: isenção (concessão com motivo gravado) é cliente sem
    // cobrança: não entra no MRR, na receita por organização nem no churn.
    if (a.reason) return [];
    // O resolvedor não admite assinatura real e concessão ao mesmo tempo:
    // com assinatura real na organização, a concessão não vira contrato.
    if (realOrgProducts.has(a.organizationId)) return [];
    const packageCode = a.packageCode as SaasPackageCode;
    return [
      {
        id: a.id,
        organizationId: a.organizationId,
        organizationName: a.organization.name,
        productId: a.productId,
        packageCode,
        standing: a.standing,
        periodEndsAt: a.periodEndsAt,
        createdAt: a.createdAt,
        monthlyCents: monthlyOf(a.offerVersion.snapshot, packageCode),
      },
    ];
  });

  const charges = await db.saasCharge.findMany({
    where: { status: "open", dueAt: { lt: now } },
    take: READ_LIMIT,
    select: { amountCents: true, status: true, dueAt: true },
  });

  return computeSaasMetrics({
    contracts: [...real, ...contractsFromAssignments(rows, now)],
    charges,
    now,
  });
}
