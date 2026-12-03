import type { OfferSnapshot } from "@backend/lib/saas-catalog/publication";
import type { EffectiveRights } from "@backend/lib/saas-catalog/types";

/**
 * Módulos do catálogo `erp_juridico` (`jur.*`, ver `saas-catalog/draft-catalog.ts`)
 * → módulos do painel do Legispro (`saas/legispro/src/lib/modules/catalog.ts`).
 * Chave desconhecida é ignorada: módulo novo no catálogo só chega ao Legispro
 * depois de entrar aqui e lá.
 */
export const LEGISPRO_MODULE_BY_CATALOG_KEY = {
  "jur.essencial": "essencial",
  "jur.processos": "processos",
  "jur.documentos": "documentos",
  "jur.financeiro": "honorarios",
  // Feature-043: integração com o SIJ (Plus/Premium; no Basic, extra).
  "jur.sij": "sij",
} as const;

/** Módulo do catálogo do SIJ. */
export const SIJ_CATALOG_KEY = "jur.sij";

export type LegisproModuleKey =
  (typeof LEGISPRO_MODULE_BY_CATALOG_KEY)[keyof typeof LEGISPRO_MODULE_BY_CATALOG_KEY];

/**
 * Módulos que o escritório pode OPERAR agora. Módulo só em leitura/exportação
 * (pacote que terminou, promoção vencida) fica de fora: o Legispro ainda não
 * tem modo somente-leitura, e liberar o módulo inteiro daria escrita grátis.
 * O `essencial` sempre vai — é a base do painel e o Legispro o inclui de toda
 * forma.
 */
export function legisproModulesFromRights(
  rights: Pick<EffectiveRights, "modules">,
  options: { legacySij?: boolean } = {},
): LegisproModuleKey[] {
  const out = new Set<LegisproModuleKey>(["essencial"]);
  if (options.legacySij) out.add("sij");
  for (const resolved of rights.modules) {
    if (resolved.access !== "operate" || resolved.killedByFlag) continue;
    const mapped = (
      LEGISPRO_MODULE_BY_CATALOG_KEY as Record<string, LegisproModuleKey>
    )[resolved.moduleKey];
    if (mapped) out.add(mapped);
  }
  return [...out].sort();
}

/**
 * A versão da oferta já conhece o SIJ (em algum pacote, na promoção ou como
 * extra)? Versão publicada antes da Feature-043 não conhece. Puro.
 */
export function offerKnowsModule(
  snapshot: Pick<OfferSnapshot, "packages" | "promotion" | "pricing">,
  moduleKey: string,
): boolean {
  const inModules = (list: readonly { key: string }[] | undefined) =>
    (list ?? []).some((m) => m.key === moduleKey);
  return (
    inModules(snapshot.packages.free) ||
    inModules(snapshot.packages.plus) ||
    inModules(snapshot.packages.premium) ||
    inModules(snapshot.promotion?.modules) ||
    Object.values(snapshot.pricing?.addons ?? {}).some(
      (addon) => addon.moduleKey === moduleKey,
    )
  );
}

/**
 * Compatibilidade da Feature-043: antes dela o SIJ valia para todo escritório.
 * Em versão que ainda não conhece o SIJ, ele continua liberado para quem tem
 * Plus/Premium pago em vigor ou está na promoção (que traz os módulos do
 * Premium). O Basic dessas versões fica sem SIJ, como o dono decidiu. Puro.
 */
export function legacySijApplies(input: {
  versionKnowsSij: boolean;
  rights: Pick<
    EffectiveRights,
    "packageCode" | "paidPackageApplies" | "promotionApplies"
  >;
}): boolean {
  if (input.versionKnowsSij) return false;
  const { packageCode, paidPackageApplies, promotionApplies } = input.rights;
  return (paidPackageApplies && packageCode !== "free") || promotionApplies;
}

/** Feature-042: OABs do DJEN. Todo plano inclui 1; o teto é 5 por escritório. */
export const DJEN_OABS_INCLUDED = 1;
export const DJEN_OABS_MAX = 5;

export interface LegisproLimits {
  djenOabs: number;
  /** Feature-063: OABs no SIJ (inclusas + extras) e meses do retroativo. */
  sijOabs?: number;
  sijRetroMonths?: number;
  users?: number;
  storageGb?: number;
  activeProcesses?: number;
}

function operateQuota(
  modules: EffectiveRights["modules"],
  moduleKey: string,
  metric: string,
): number | undefined {
  const found = modules.find(
    (module) =>
      module.moduleKey === moduleKey &&
      module.access === "operate" &&
      // A5.6: módulo em somente leitura (`read_only`: carência vencida) segue
      // visível, mas NÃO manda cota: sem cota o LegisPro fecha a criação de
      // usuário, processo e documento, em vez de liberar até o teto do plano
      // que já não está pago.
      module.write &&
      !module.killedByFlag,
  );
  const value = found?.limits[metric];
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return undefined;
  }
  const floored = Math.floor(value);
  return Number.isSafeInteger(floored) ? floored : undefined;
}

/**
 * Cotas que o LegisPro deve aplicar. Só entra número calculado de um módulo
 * em operação. Cota que não deu para calcular fica de fora: o LegisPro fecha,
 * em vez de tratar ausência como ilimitado. OABs seguem a inclusa + extras.
 */
export function legisproLimitsFromRights(
  rights: Pick<EffectiveRights, "modules">,
  /**
   * Feature-063: só manda `sijOabs`/`sijRetroMonths` com o LegisPro que já os
   * conhece (Bloco A). O LegisPro antigo recusa chave desconhecida em `limits`.
   */
  options: { sijLimits?: boolean } = {},
): LegisproLimits {
  const users = operateQuota(rights.modules, "jur.essencial", "users");
  const storageGb = operateQuota(rights.modules, "jur.documentos", "storageGb");
  const activeProcesses = operateQuota(
    rights.modules,
    "jur.processos",
    "activeProcesses",
  );
  // Feature-063: teto do LegisPro (sijOabs 0–50, sijRetroMonths 1–12); fora
  // da faixa o LegisPro recusaria o JSON inteiro, então o valor é limitado aqui.
  const sijOabs = options.sijLimits
    ? operateQuota(rights.modules, "jur.sij", "sijOabs")
    : undefined;
  const sijRetroMonths = options.sijLimits
    ? operateQuota(rights.modules, "jur.sij", "sijRetroMonths")
    : undefined;
  return {
    djenOabs: djenOabsFromRights(rights),
    ...(sijOabs !== undefined ? { sijOabs: Math.min(50, sijOabs) } : {}),
    ...(sijRetroMonths !== undefined && sijRetroMonths >= 1
      ? { sijRetroMonths: Math.min(12, sijRetroMonths) }
      : {}),
    ...(users !== undefined ? { users } : {}),
    ...(storageGb !== undefined ? { storageGb } : {}),
    ...(activeProcesses !== undefined ? { activeProcesses } : {}),
  };
}

/**
 * Quantas OABs o escritório monitora no DJEN: a inclusa mais o que os extras
 * somaram na cota `djenOabs` do módulo de Processos em operação, até o teto.
 * O pacote não define essa cota (só o extra), então ela conta apenas extras.
 * Puro.
 */
export function djenOabsFromRights(
  rights: Pick<EffectiveRights, "modules">,
): number {
  const processos = rights.modules.find(
    (m) =>
      m.moduleKey === "jur.processos" &&
      m.access === "operate" &&
      !m.killedByFlag,
  );
  const extras = processos?.limits.djenOabs ?? 0;
  const total =
    DJEN_OABS_INCLUDED + (Number.isFinite(extras) ? Math.max(0, extras) : 0);
  return Math.min(DJEN_OABS_MAX, Math.floor(total));
}
