/**
 * Direito efetivo de uma organização — função pura.
 *
 * Free versionado
 *   + promoção vigente (só se não houver pacote pago em vigor)
 *   + pacote pago em vigor (substitui a faixa; não soma com a promoção)
 *   + módulos avulsos e complementos ativos.
 *
 * Não lê banco, não olha o tenant `leadforge` e não emite fatura.
 * O trial de 7 dias do ciclo de vida não entra nesta conta.
 */

import { addonOnlyMetrics } from "./draft-catalog";
import type {
  AddonGrant,
  CatalogModule,
  EffectiveRights,
  EffectiveRightsInput,
  LimitMap,
  PackageSubscription,
  PaidStanding,
  PromotionGrant,
  ResolvedModule,
} from "./types";

interface Acc {
  write: boolean;
  limits: LimitMap;
  sources: Set<string>;
}

const EMPTY_USAGE: Record<string, number> = {};

function cloneLimits(limits: LimitMap): LimitMap {
  return { ...limits };
}

function maxLimits(base: LimitMap, extra: LimitMap): LimitMap {
  const next = cloneLimits(base);
  for (const [metric, value] of Object.entries(extra)) {
    const current = next[metric];
    next[metric] = current === undefined ? value : Math.max(current, value);
  }
  return next;
}

function replaceLimits(current: LimitMap, incoming: LimitMap): LimitMap {
  return { ...current, ...incoming };
}

function addAmount(limits: LimitMap, metric: string, amount: number): LimitMap {
  const next = cloneLimits(limits);
  next[metric] = (next[metric] ?? 0) + amount;
  return next;
}

function sameScope(
  item: { organizationId: string; productKey: string; offerVersionId: string },
  input: EffectiveRightsInput,
): boolean {
  return (
    item.organizationId === input.organizationId &&
    item.productKey === input.productKey &&
    item.offerVersionId === input.offer.id
  );
}

function paidInForce(
  item: { standing: PaidStanding; periodEndsAt: Date | null },
  now: Date,
): "operate" | "read_only" | "off" {
  if (item.standing === "active") return "operate";
  if (
    (item.standing === "past_due" ||
      item.standing === "cancel_at_period_end") &&
    item.periodEndsAt !== null &&
    now.getTime() < item.periodEndsAt.getTime()
  ) {
    return "operate";
  }
  if (item.standing === "read_only") return "read_only";
  return "off";
}

function promotionApplies(
  grant: PromotionGrant | null,
  input: EffectiveRightsInput,
): boolean {
  if (!grant || !sameScope(grant, input)) return false;
  const now = input.now.getTime();
  return now >= grant.startsAt.getTime() && now < grant.endsAt.getTime();
}

/**
 * Promoção, teste e pacote gratuito trazem só as cotas do próprio pacote.
 * Métrica que só existe em extra (`djenOabs` e qualquer `stack: add`) não
 * entra por esses caminhos; o extra pago soma depois, em `applyAddons`.
 */
function packageLimitsOnly(
  module: CatalogModule,
  productKey: string,
): CatalogModule {
  const banned = addonOnlyMetrics(productKey).filter(
    (item) => item.moduleKey === module.key,
  );
  if (banned.length === 0) return module;
  const limits = { ...module.limits };
  for (const item of banned) delete limits[item.metric];
  return { ...module, limits };
}

function put(
  map: Map<string, Acc>,
  module: CatalogModule,
  source: string,
  mode: "max" | "replace",
): void {
  const current = map.get(module.key);
  if (!current) {
    map.set(module.key, {
      write: module.write,
      limits: cloneLimits(module.limits),
      sources: new Set([source]),
    });
    return;
  }
  current.sources.add(source);
  current.write =
    mode === "replace" ? module.write : current.write || module.write;
  current.limits =
    mode === "replace"
      ? replaceLimits(current.limits, module.limits)
      : maxLimits(current.limits, module.limits);
}

function applyAddons(
  map: Map<string, Acc>,
  addons: readonly AddonGrant[],
  input: EffectiveRightsInput,
): void {
  for (const addon of addons) {
    if (!sameScope(addon, input)) continue;
    if (paidInForce(addon, input.now) === "off") continue;
    if (addon.stack === "add") {
      if (!addon.metric || addon.amount === null) continue;
      const current = map.get(addon.moduleKey);
      if (!current) continue;
      current.limits = addAmount(current.limits, addon.metric, addon.amount);
      current.sources.add("addon");
      continue;
    }
    if (map.has(addon.moduleKey) || !addon.module) continue;
    put(map, addon.module, "addon", "max");
  }
}

function usageOf(
  usage: EffectiveRightsInput["usage"],
  moduleKey: string,
): Record<string, number> {
  return usage[moduleKey] ?? EMPTY_USAGE;
}

function overQuota(limits: LimitMap, used: Record<string, number>): boolean {
  return Object.entries(limits).some(
    ([metric, cap]) => (used[metric] ?? 0) > cap,
  );
}

function atCap(limits: LimitMap, used: Record<string, number>): boolean {
  return Object.entries(limits).some(
    ([metric, cap]) => (used[metric] ?? 0) >= cap,
  );
}

function finish(
  map: Map<string, Acc>,
  input: EffectiveRightsInput,
  access: "operate" | "read_export",
): ResolvedModule[] {
  const modules: ResolvedModule[] = [];
  for (const [moduleKey, acc] of map) {
    const flag = input.technicalFlags?.[moduleKey];
    const blockCreate = flag === "block_create";
    const emergency = flag === "emergency";
    const killedByFlag = blockCreate || emergency;
    const used = usageOf(input.usage, moduleKey);
    const over = access === "operate" && overQuota(acc.limits, used);
    const canRead = !emergency;
    modules.push({
      moduleKey,
      access,
      write: acc.write,
      limits: acc.limits,
      used: { ...used },
      overQuota: over,
      canCreate:
        access === "operate" &&
        acc.write &&
        !killedByFlag &&
        !atCap(acc.limits, used),
      canRead,
      canExport: canRead,
      killedByFlag,
      sources: [...acc.sources],
    });
  }
  return modules;
}

/**
 * Calcula o direito de uma organização. Concessões de outra organização,
 * de outro produto ou de outra versão comercial são ignoradas.
 */
export function resolveEffectiveRights(
  input: EffectiveRightsInput,
): EffectiveRights {
  if (input.offer.productKey !== input.productKey) {
    return {
      organizationId: input.organizationId,
      productKey: input.productKey,
      offerVersionId: input.offer.id,
      promotionApplies: false,
      paidPackageApplies: false,
      packageCode: "free",
      generatesInvoice: false,
      modules: [],
    };
  }

  const free = new Map<string, Acc>();
  // Basic pago (Feature-028.2): a versão que precifica o Basic não tem piso
  // gratuito — quem não assinou fica só com a promoção (e, depois, leitura).
  if (!input.offer.pricing?.packages.free) {
    for (const catalogModule of input.offer.packages.free) {
      put(
        free,
        packageLimitsOnly(catalogModule, input.productKey),
        "free",
        "max",
      );
    }
  }

  const paid = packageInForce(input);
  const promoOn =
    paid === "off" &&
    !input.promotionForfeited &&
    promotionApplies(input.promotion, input);

  const operate = new Map<string, Acc>();
  for (const [key, acc] of free) {
    operate.set(key, {
      write: acc.write,
      limits: cloneLimits(acc.limits),
      sources: new Set(acc.sources),
    });
  }

  if (promoOn && input.offer.promotion) {
    for (const catalogModule of input.offer.promotion.modules) {
      put(
        operate,
        packageLimitsOnly(catalogModule, input.productKey),
        "promotion",
        "max",
      );
    }
  }

  if (paid !== "off" && input.paidPackage) {
    const code = input.paidPackage.packageCode;
    for (const catalogModule of input.offer.packages[code]) {
      const readOnly = paid === "read_only" || !catalogModule.write;
      put(
        operate,
        { ...catalogModule, write: !readOnly && catalogModule.write },
        "package",
        "replace",
      );
    }
  }

  applyAddons(operate, input.addons, input);

  if (paid === "read_only") {
    for (const acc of operate.values()) acc.write = false;
  }

  const operatedKeys = new Set(operate.keys());
  const preserved = preservedFromPromotion(input, operatedKeys);
  preserveEndedPackage(preserved, input, operatedKeys);
  for (const legacy of input.legacyModules ?? []) {
    if (operatedKeys.has(legacy.key)) continue;
    put(preserved, { ...legacy, write: false }, "legacy_version", "max");
  }
  const modules = [
    ...finish(operate, input, "operate"),
    ...finish(preserved, input, "read_export").map((module) => ({
      ...module,
      canCreate: false,
      overQuota: false,
    })),
  ];

  return {
    organizationId: input.organizationId,
    productKey: input.productKey,
    offerVersionId: input.offer.id,
    promotionApplies: promoOn,
    paidPackageApplies: paid !== "off",
    packageCode:
      paid !== "off" && input.paidPackage
        ? input.paidPackage.packageCode
        : "free",
    generatesInvoice: false,
    modules,
  };
}

function packageInForce(
  input: EffectiveRightsInput,
): "operate" | "read_only" | "off" {
  const paid: PackageSubscription | null = input.paidPackage;
  if (!paid || !sameScope(paid, input)) return "off";
  return paidInForce(paid, input.now);
}

function preservedFromPromotion(
  input: EffectiveRightsInput,
  operatedKeys: Set<string>,
): Map<string, Acc> {
  const map = new Map<string, Acc>();
  const grant = input.promotion;
  if (!grant || !sameScope(grant, input) || !input.offer.promotion) return map;
  if (!input.promotionForfeited && promotionApplies(grant, input)) return map;
  for (const catalogModule of input.offer.promotion.modules) {
    if (operatedKeys.has(catalogModule.key)) continue;
    put(
      map,
      {
        ...packageLimitsOnly(catalogModule, input.productKey),
        write: false,
      },
      "expired_promotion",
      "max",
    );
  }
  return map;
}

/**
 * D2: quando o direito pago acaba, nada some. Os módulos do pacote que
 * terminou ficam em leitura e exportação; criar fica bloqueado.
 */
function preserveEndedPackage(
  map: Map<string, Acc>,
  input: EffectiveRightsInput,
  operatedKeys: Set<string>,
): void {
  const code = input.endedPaidPackage;
  if (!code) return;
  for (const catalogModule of input.offer.packages[code]) {
    if (operatedKeys.has(catalogModule.key)) continue;
    put(map, { ...catalogModule, write: false }, "ended_package", "max");
  }
}

export function moduleByKey(
  rights: EffectiveRights,
  moduleKey: string,
): ResolvedModule | undefined {
  return rights.modules.find((module) => module.moduleKey === moduleKey);
}
