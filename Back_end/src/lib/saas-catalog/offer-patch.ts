/**
 * Edição de uma versão de oferta como PATCH sobre o snapshot publicado —
 * Feature-018.4. Parte pura: sem banco, sem relógio.
 *
 * O painel nunca manda o snapshot inteiro. Manda só o que quer mudar (preço de
 * Plus/Premium e cotas de módulos que JÁ existem), e o servidor aplica sobre a
 * última versão publicada e revalida o resultado inteiro com o mesmo parse da
 * publicação. Assim o painel não consegue inventar módulo, métrica, pacote nem
 * campo: o que não está no patch, nem no snapshot de origem, não existe.
 *
 * Regras (D6 segue pendente):
 *  - o preço resultante é SEMPRE `internal_test`; preço `approved` não se edita
 *    aqui (exige decisão do proprietário);
 *  - limite: só módulo que já está no pacote e só métrica que o módulo já tem,
 *    inteiro e não negativo;
 *  - itens: incluir um módulo num pacote só copia a definição de um módulo
 *    que JÁ existe em outro pacote da mesma versão; excluir tira o módulo do
 *    pacote. Ninguém cria módulo novo por aqui. Vale só para quem contratar a
 *    nova versão: organizações existentes mantêm a versão congelada delas;
 *  - complementos precificados (`addons`) passam intactos.
 */

import {
  SaasCatalogError,
  parseOfferSnapshot,
  type OfferSnapshot,
} from "./publication";
import type {
  OfferPricing,
  PackagePrice,
  SaasPackageCode,
  SaasPricedPackageCode,
} from "./types";

export interface OfferPatch {
  /** `yearlyCents: null` remove o preço anual; ausente mantém o que há. */
  pricing?: Partial<
    Record<
      SaasPricedPackageCode,
      { monthlyCents: number; yearlyCents?: number | null }
    >
  >;
  /** Itens do pacote: módulos incluídos e excluídos (aplicados antes das cotas). */
  modules?: Partial<
    Record<SaasPackageCode, { add?: string[]; remove?: string[] }>
  >;
  /** pacote → módulo → métrica → cota. */
  limits?: Partial<
    Record<SaasPackageCode, Record<string, Record<string, number>>>
  >;
}

export function applyOfferPatch(
  base: OfferSnapshot,
  patch: OfferPatch,
): OfferSnapshot {
  const next = structuredClone(base) as OfferSnapshot;

  if (patch.pricing && Object.keys(patch.pricing).length > 0) {
    if (base.pricing?.stage === "approved") {
      throw new SaasCatalogError(
        "PRICING_INVALID",
        "preço aprovado não é editado aqui: exige decisão do proprietário",
      );
    }
    const packages: Partial<Record<SaasPricedPackageCode, PackagePrice>> = {
      ...(base.pricing?.packages ?? {}),
    };
    for (const [code, edit] of Object.entries(patch.pricing) as [
      SaasPricedPackageCode,
      { monthlyCents: number; yearlyCents?: number | null },
    ][]) {
      const price: PackagePrice = { monthlyCents: edit.monthlyCents };
      const yearly =
        edit.yearlyCents === undefined
          ? packages[code]?.yearlyCents
          : edit.yearlyCents;
      if (yearly != null) price.yearlyCents = yearly;
      packages[code] = price;
    }
    const pricing: OfferPricing = {
      stage: "internal_test",
      currency: "BRL",
      packages,
      ...(base.pricing?.addons ? { addons: base.pricing.addons } : {}),
    };
    next.pricing = pricing;
  }

  const PACKAGE_ORDER: SaasPackageCode[] = ["premium", "plus", "free"];
  for (const [pkg, edit] of Object.entries(patch.modules ?? {}) as [
    SaasPackageCode,
    { add?: string[]; remove?: string[] },
  ][]) {
    for (const key of edit.remove ?? []) {
      const index = next.packages[pkg].findIndex((m) => m.key === key);
      if (index < 0) {
        throw new SaasCatalogError(
          "SNAPSHOT_INVALID",
          `o módulo ${key} não está no pacote ${pkg}`,
        );
      }
      next.packages[pkg].splice(index, 1);
    }
    for (const key of edit.add ?? []) {
      if (next.packages[pkg].some((m) => m.key === key)) {
        throw new SaasCatalogError(
          "SNAPSHOT_INVALID",
          `o módulo ${key} já está no pacote ${pkg}`,
        );
      }
      const source = PACKAGE_ORDER.filter((code) => code !== pkg)
        .map((code) => base.packages[code].find((m) => m.key === key))
        .find((m) => m !== undefined);
      if (!source) {
        throw new SaasCatalogError(
          "SNAPSHOT_INVALID",
          `o módulo ${key} não existe em nenhum pacote desta versão`,
        );
      }
      next.packages[pkg].push(structuredClone(source));
    }
  }

  for (const [pkg, modules] of Object.entries(patch.limits ?? {}) as [
    SaasPackageCode,
    Record<string, Record<string, number>>,
  ][]) {
    for (const [moduleKey, metrics] of Object.entries(modules)) {
      const mod = next.packages[pkg]?.find((m) => m.key === moduleKey);
      if (!mod) {
        throw new SaasCatalogError(
          "SNAPSHOT_INVALID",
          `o módulo ${moduleKey} não existe no pacote ${pkg}`,
        );
      }
      for (const [metric, amount] of Object.entries(metrics)) {
        if (!Object.hasOwn(mod.limits, metric)) {
          throw new SaasCatalogError(
            "SNAPSHOT_INVALID",
            `a métrica ${metric} não existe em ${moduleKey}`,
          );
        }
        mod.limits[metric] = amount;
      }
    }
  }

  // Mesma validação de uma publicação: o resultado é um snapshot inteiro e válido.
  return parseOfferSnapshot(JSON.parse(JSON.stringify(next)));
}

/** Resumo legível do que mudou, para a trilha e para a confirmação da tela. */
export function describeOfferChanges(
  before: OfferSnapshot,
  after: OfferSnapshot,
): string[] {
  const changes: string[] = [];
  for (const code of ["plus", "premium"] as const) {
    const a = before.pricing?.packages[code];
    const b = after.pricing?.packages[code];
    if (a?.monthlyCents !== b?.monthlyCents) {
      changes.push(
        `${code}.mensal: ${a?.monthlyCents ?? "—"} → ${b?.monthlyCents ?? "—"}`,
      );
    }
    if (a?.yearlyCents !== b?.yearlyCents) {
      changes.push(
        `${code}.anual: ${a?.yearlyCents ?? "—"} → ${b?.yearlyCents ?? "—"}`,
      );
    }
  }
  for (const pkg of ["free", "plus", "premium"] as const) {
    for (const mod of before.packages[pkg]) {
      if (!after.packages[pkg].some((m) => m.key === mod.key)) {
        changes.push(`${pkg}: -${mod.key}`);
      }
    }
    for (const mod of after.packages[pkg]) {
      if (!before.packages[pkg].some((m) => m.key === mod.key)) {
        changes.push(`${pkg}: +${mod.key}`);
      }
    }
    for (const mod of after.packages[pkg]) {
      const old = before.packages[pkg].find((m) => m.key === mod.key);
      for (const [metric, amount] of Object.entries(mod.limits)) {
        const was = old?.limits[metric];
        if (was !== amount) {
          changes.push(
            `${pkg}.${mod.key}.${metric}: ${was ?? "—"} → ${amount}`,
          );
        }
      }
    }
  }
  return changes;
}
