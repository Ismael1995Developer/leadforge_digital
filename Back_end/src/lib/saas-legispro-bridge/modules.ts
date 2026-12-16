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
  /**
   * Feature-074.2: promoção concedida com fornecedor pago bloqueado (todas as
   * concessões novas) não liga o SIJ legado. Ausente = concessão antiga, que
   * mantém o direito que já tinha.
   */
  promotionPaidProvidersBlocked?: boolean;
}): boolean {
  if (input.versionKnowsSij) return false;
  const { packageCode, paidPackageApplies, promotionApplies } = input.rights;
  return (
    (paidPackageApplies && packageCode !== "free") ||
    (promotionApplies && !input.promotionPaidProvidersBlocked)
  );
}

/**
 * Módulos de fornecedor PAGO por consulta/OAB (custo variável para a LeadForge).
 * O teste gratuito nunca os liga sozinho (Feature-074.2): no teste, o
 * monitoramento avançado é só demonstração fictícia.
 */
export const PAID_PROVIDER_CATALOG_KEYS: readonly string[] = [SIJ_CATALOG_KEY];

/**
 * Feature-074.2: tira dos direitos os módulos de fornecedor pago que só
 * existem pela promoção. Pacote pago, extra contratado ou isenção continuam
 * valendo (a fonte deles não é `promotion`). Puro.
 */
export function withoutPromotionPaidProviders<
  R extends Pick<EffectiveRights, "modules">,
>(rights: R): R {
  return {
    ...rights,
    modules: rights.modules.filter(
      (module) =>
        !(
          PAID_PROVIDER_CATALOG_KEYS.includes(module.moduleKey) &&
          module.sources.length > 0 &&
          module.sources.every((source) => source === "promotion")
        ),
    ),
  };
}

/** Marca gravada no evento `promotion_granted` das concessões novas. */
export const PROMOTION_PAID_PROVIDERS_BLOCKED = "paidProvidersBlocked";

/** A concessão foi gravada com o fornecedor pago bloqueado? Puro. */
export function promotionBlocksPaidProviders(payload: unknown): boolean {
  return (
    typeof payload === "object" &&
    payload !== null &&
    (payload as Record<string, unknown>)[PROMOTION_PAID_PROVIDERS_BLOCKED] ===
      true
  );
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

/**
 * A5.6 — promoção só vale como fonte de cota com direito explícito: janela
 * vigente (`promotionApplies`) e SEM pacote pago em vigor. O cálculo de
 * direitos já impede isso; aqui é a segunda trava na saída da ponte, para que
 * um módulo que só existe por promoção (`sources` = promotion) nunca leve
 * limites de pacote maior a quem tem plano ativo menor ou promoção vencida.
 */
function promotionBlocked(
  module: EffectiveRights["modules"][number],
  state: PromotionState,
): boolean {
  if (state.promotionApplies === undefined) return false;
  const promoOnly =
    module.sources.length > 0 &&
    module.sources.every((source) => source === "promotion");
  if (!promoOnly) return false;
  return !state.promotionApplies || state.paidPackageApplies === true;
}

type PromotionState = Partial<
  Pick<EffectiveRights, "promotionApplies" | "paidPackageApplies">
>;

function operateQuota(
  modules: EffectiveRights["modules"],
  moduleKey: string,
  metric: string,
  state: PromotionState = {},
): number | undefined {
  const found = modules.find(
    (module) =>
      !promotionBlocked(module, state) &&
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
  rights: Pick<EffectiveRights, "modules"> & PromotionState,
  /**
   * Feature-063: só manda `sijOabs`/`sijRetroMonths` com o LegisPro que já os
   * conhece (Bloco A). O LegisPro antigo recusa chave desconhecida em `limits`.
   */
  options: { sijLimits?: boolean } = {},
): LegisproLimits {
  const users = operateQuota(rights.modules, "jur.essencial", "users", rights);
  const storageGb = operateQuota(
    rights.modules,
    "jur.documentos",
    "storageGb",
    rights,
  );
  const activeProcesses = operateQuota(
    rights.modules,
    "jur.processos",
    "activeProcesses",
    rights,
  );
  // Feature-063: teto do LegisPro (sijOabs 0–50, sijRetroMonths 1–12); fora
  // da faixa o LegisPro recusaria o JSON inteiro, então o valor é limitado aqui.
  const sijOabs = options.sijLimits
    ? operateQuota(rights.modules, "jur.sij", "sijOabs", rights)
    : undefined;
  const sijRetroMonths = options.sijLimits
    ? operateQuota(rights.modules, "jur.sij", "sijRetroMonths", rights)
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

/**
 * A5.6 — modo somente leitura do escritório no LegisPro.
 *
 * `read_only` quando há direito sobre módulos, mas NENHUM deles pode gravar:
 * carência vencida (pacote em somente leitura), assinatura encerrada ou
 * promoção vencida numa versão sem piso gratuito. Basta UM módulo operável com
 * escrita (e sem corte por flag) para o escritório operar normalmente: o corte
 * fino de cada módulo continua pela cota e pela lista de módulos. Sem nenhum
 * módulo (direito indisponível) devolve `normal`: quem decide nesse caso é o
 * `access`/bloqueio, não a leitura. Puro.
 */
export function legisproCommercialMode(
  rights: Pick<EffectiveRights, "modules">,
): "normal" | "read_only" {
  if (rights.modules.length === 0) return "normal";
  const canWrite = rights.modules.some(
    (module) =>
      module.access === "operate" && module.write && !module.killedByFlag,
  );
  return canWrite ? "normal" : "read_only";
}
