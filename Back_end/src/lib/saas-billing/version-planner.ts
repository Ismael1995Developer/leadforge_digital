/**
 * Planejador de transição de versão da oferta (Feature-015.6.2).
 *
 * Função PURA: recebe a versão de origem, a de destino e o estado da
 * organização já lido, e devolve o que aconteceria. Não lê banco, não escreve,
 * não consulta relógio global (o tempo vem por parâmetro) e não troca versão.
 *
 * Políticas aplicadas:
 * - D28: ninguém muda sozinho; o plano só descreve uma transição autorizada.
 * - D29: preço maior da próxima cobrança exige consentimento explícito.
 * - D30: promoção ativa impede a transição.
 * - D31: pacote ou complemento que não existe ou não cabe no destino bloqueia.
 * - D2: módulo que sai fica em leitura e exportação (aviso, não bloqueio).
 * - Cobrança do próximo período já aberta: o valor dela está congelado, então a
 *   transição é deslocada para o período seguinte.
 * - D6: nenhum preço real; o planejador só compara os valores congelados.
 */

import { createHash } from "node:crypto";
import type { OfferSnapshot } from "../saas-catalog/publication";
import type { CatalogModule } from "../saas-catalog/types";
import { priceAddonLine, priceChargeWithAddons } from "./pricing";
import {
  SaasBillingError,
  type SaasBillingCycle,
  type SaasPricedPackageCode,
} from "./types";

export type BlockerCode =
  | "same_version"
  | "destination_not_released"
  | "promotion_active"
  | "subscription_not_active"
  | "subscription_period_elapsed"
  | "simulated_grants_present"
  | "source_unpriced"
  | "destination_unpriced"
  | "package_removed"
  | "addon_removed"
  | "addon_incompatible"
  | "addon_unpriced";

export type NoticeCode = "module_removed" | "limit_lowered" | "metric_removed";

export interface Blocker {
  code: BlockerCode;
  detail?: string;
}

export interface Notice {
  code: NoticeCode;
  detail: string;
}

export interface PlannerSubscription {
  status: string;
  packageCode: SaasPricedPackageCode;
  pendingPackageCode: SaasPricedPackageCode | null;
  billingCycle: SaasBillingCycle;
  currentPeriodEnd: Date | null;
  /** Fim do período da cobrança do próximo período, se já está em aberto. */
  openChargePeriodEnd: Date | null;
  addons: readonly { addonKey: string; status: string }[];
}

export interface PlannerInput {
  now: Date;
  organizationId: string;
  productId: string;
  fromVersionId: string;
  toVersionId: string;
  from: Pick<OfferSnapshot, "packages" | "pricing">;
  to: Pick<OfferSnapshot, "packages" | "pricing">;
  /** Destino é o alvo de migração liberado hoje. */
  toReleased: boolean;
  subscriptionId: string | null;
  subscription: PlannerSubscription | null;
  /** Fim da promoção da organização (qualquer versão), se houver. */
  promotionEndsAt: Date | null;
  /** D25: houve ativação paga, então a promoção já não vale mesmo na janela. */
  promotionForfeited: boolean;
  /** Pacotes ou complementos simulados em vigor na versão de origem. */
  simulatedGrants: number;
}

export interface PlanPrice {
  currentCents: number;
  nextCents: number;
  currency: "BRL";
  increase: boolean;
}

export interface PlanResult {
  canSchedule: boolean;
  blockers: Blocker[];
  notices: Notice[];
  effective: {
    kind: "immediate" | "next_period";
    at: Date | null;
    /** Deslocada por haver cobrança do próximo período já aberta. */
    shifted: boolean;
  };
  price: PlanPrice | null;
  requiresConsent: boolean;
  /** Módulos que saem da oferta: continuam em leitura e exportação (D2). */
  legacyModules: string[];
  quoteHash: string;
}

const LIVE_ADDON = new Set(["scheduled", "active"]);

function moduleMap(
  snapshot: Pick<OfferSnapshot, "packages">,
  packageCode: SaasPricedPackageCode | null,
): Map<string, CatalogModule> {
  const map = new Map<string, CatalogModule>();
  for (const entry of snapshot.packages.free) map.set(entry.key, entry);
  if (packageCode) {
    for (const entry of snapshot.packages[packageCode]) {
      map.set(entry.key, entry);
    }
  }
  return map;
}

function diffModules(
  from: Map<string, CatalogModule>,
  to: Map<string, CatalogModule>,
) {
  const notices: Notice[] = [];
  const legacy: string[] = [];
  for (const [key, before] of [...from].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const after = to.get(key);
    if (!after) {
      legacy.push(key);
      notices.push({ code: "module_removed", detail: key });
      continue;
    }
    for (const [metric, was] of Object.entries(before.limits).sort(([a], [b]) =>
      a.localeCompare(b),
    )) {
      const now = after.limits[metric];
      if (now === undefined) {
        notices.push({ code: "metric_removed", detail: `${key}.${metric}` });
      } else if (now < was) {
        notices.push({
          code: "limit_lowered",
          detail: `${key}.${metric}: ${was} → ${now}`,
        });
      }
    }
  }
  return { notices, legacy };
}

function tryPrice<T>(
  run: () => T,
): { ok: true; value: T } | { ok: false; code: string } {
  try {
    return { ok: true, value: run() };
  } catch (error) {
    if (error instanceof SaasBillingError) {
      return { ok: false, code: error.code };
    }
    throw error;
  }
}

export function planVersionTransition(input: PlannerInput): PlanResult {
  const blockers: Blocker[] = [];
  const notices: Notice[] = [];
  const sub = input.subscription;

  if (input.fromVersionId === input.toVersionId) {
    blockers.push({ code: "same_version" });
  }
  if (!input.toReleased) blockers.push({ code: "destination_not_released" });
  // D30: promoção ativa impede a transição.
  if (
    input.promotionEndsAt &&
    !input.promotionForfeited &&
    input.now.getTime() < input.promotionEndsAt.getTime()
  ) {
    blockers.push({ code: "promotion_active" });
  }
  if (input.simulatedGrants > 0) {
    blockers.push({
      code: "simulated_grants_present",
      detail: String(input.simulatedGrants),
    });
  }

  let effective: PlanResult["effective"] = {
    kind: "immediate",
    at: null,
    shifted: false,
  };
  let price: PlanPrice | null = null;
  let packageForModules: SaasPricedPackageCode | null = null;
  // Composição comercial que o titular enxerga (entra no hash v2).
  let composition: unknown = null;

  if (sub) {
    if (sub.status !== "active" || !sub.currentPeriodEnd) {
      blockers.push({ code: "subscription_not_active", detail: sub.status });
    } else if (input.now.getTime() >= sub.currentPeriodEnd.getTime()) {
      blockers.push({ code: "subscription_period_elapsed" });
    } else {
      // Cobrança do próximo período já aberta: o valor dela está congelado.
      const shifted = sub.openChargePeriodEnd !== null;
      effective = {
        kind: "next_period",
        at: sub.openChargePeriodEnd ?? sub.currentPeriodEnd,
        shifted,
      };
    }

    // O pacote do próximo período (o agendado, se houver) e seus complementos.
    const nextPackage = sub.pendingPackageCode ?? sub.packageCode;
    packageForModules = nextPackage;
    const addonKeys = sub.addons
      .filter((addon) => LIVE_ADDON.has(addon.status))
      .map((addon) => addon.addonKey);

    const current = tryPrice(() =>
      priceChargeWithAddons(
        input.from,
        nextPackage,
        sub.billingCycle,
        addonKeys,
      ),
    );
    // Falha fechada: sem o preço da origem não há comparação (D29) e o plano
    // não pode seguir como se não houvesse aumento.
    if (!current.ok) {
      blockers.push({ code: "source_unpriced", detail: nextPackage });
    }
    const destPackage = tryPrice(() =>
      priceChargeWithAddons(input.to, nextPackage, sub.billingCycle, []),
    );
    if (!destPackage.ok) {
      blockers.push({
        code:
          destPackage.code === "PRICING_ABSENT"
            ? "destination_unpriced"
            : "package_removed",
        detail: nextPackage,
      });
    }
    // D31: cada complemento vivo precisa existir, caber no pacote e ter preço.
    for (const key of [...addonKeys].sort()) {
      const line = tryPrice(() =>
        priceAddonLine(input.to, key, nextPackage, sub.billingCycle),
      );
      if (line.ok) continue;
      blockers.push({
        code:
          line.code === "ADDON_UNKNOWN"
            ? "addon_removed"
            : line.code === "ADDON_INCOMPATIBLE"
              ? "addon_incompatible"
              : "addon_unpriced",
        detail: key,
      });
    }
    if (
      current.ok &&
      destPackage.ok &&
      !blockers.some((b) => b.code.startsWith("addon_"))
    ) {
      const next = priceChargeWithAddons(
        input.to,
        nextPackage,
        sub.billingCycle,
        addonKeys,
      );
      composition = {
        cycle: sub.billingCycle,
        from: sub.packageCode,
        package: nextPackage,
        currency: next.currency,
        current: current.value.lines.map((l) => [l.code, l.amountCents]),
        next: next.lines.map((l) => [l.code, l.amountCents]),
      };
      price = {
        currentCents: current.value.amountCents,
        nextCents: next.amountCents,
        currency: "BRL",
        // D29: só o aumento exige novo consentimento.
        increase: next.amountCents > current.value.amountCents,
      };
    }
  }

  const { notices: moduleNotices, legacy } = diffModules(
    moduleMap(input.from, packageForModules),
    moduleMap(input.to, packageForModules),
  );
  notices.push(...moduleNotices);

  const requiresConsent = price?.increase === true;
  const quoteHash = createHash("sha256")
    .update(
      `saas-transition-quote:v2:${JSON.stringify([
        input.organizationId,
        input.productId,
        input.subscriptionId ?? "-",
        input.fromVersionId,
        input.toVersionId,
        effective.kind,
        effective.at?.toISOString() ?? "-",
        price?.currentCents ?? null,
        price?.nextCents ?? null,
        composition,
        legacy,
      ])}`,
    )
    .digest("hex");

  return {
    canSchedule: blockers.length === 0,
    blockers,
    notices,
    effective,
    price,
    requiresConsent,
    legacyModules: legacy,
    quoteHash,
  };
}
