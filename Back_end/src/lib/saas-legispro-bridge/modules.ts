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
