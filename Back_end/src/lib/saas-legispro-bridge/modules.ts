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
} as const;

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
): LegisproModuleKey[] {
  const out = new Set<LegisproModuleKey>(["essencial"]);
  for (const resolved of rights.modules) {
    if (resolved.access !== "operate" || resolved.killedByFlag) continue;
    const mapped = (
      LEGISPRO_MODULE_BY_CATALOG_KEY as Record<string, LegisproModuleKey>
    )[resolved.moduleKey];
    if (mapped) out.add(mapped);
  }
  return [...out].sort();
}
