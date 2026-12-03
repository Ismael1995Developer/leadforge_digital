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
 *  - o preço resultante é `internal_test`, salvo quando quem chama pede a
 *    etapa `approved` (preço comercial, Feature-022.2): exige Plus e Premium
 *    com preço mensal. Versão `approved` já publicada nunca é editada: o
 *    patch gera outra versão, que precisa pedir `approved` de novo;
 *  - limite: só módulo que já está no pacote e só métrica que o módulo já tem,
 *    inteiro e não negativo;
 *  - itens: incluir um módulo num pacote só copia a definição de um módulo
 *    que JÁ existe em outro pacote da mesma versão; excluir tira o módulo do
 *    pacote. Ninguém cria módulo novo por aqui. Vale só para quem contratar a
 *    nova versão: organizações existentes mantêm a versão congelada delas;
 *  - recursos extras (`addons`, Feature-029): o patch cria, edita ou remove
 *    (`null`) um extra da versão nova. Extra de cota (`add`) traz métrica e
 *    quantidade; extra de módulo (`grant`) só nomeia um módulo que JÁ existe
 *    em algum pacote (a definição é copiada, nunca inventada). Quem já
 *    contratou mantém a versão congelada.
 *  - Feature-043: com `productKey`, incluir ou vender como extra um módulo que
 *    nenhum pacote tem ainda usa a definição-modelo do catálogo do produto
 *    (`catalogModuleTemplate`) — ainda nunca inventada pelo painel.
 */

import {
  SaasCatalogError,
  parseOfferSnapshot,
  type OfferSnapshot,
} from "./publication";
import type {
  AddonOffer,
  OfferPricing,
  PackagePrice,
  SaasPackageCode,
  SaasPricedPackageCode,
} from "./types";
import { catalogModuleTemplate } from "./draft-catalog";
import { auditAddons } from "./addon-check";
import { addonLabelMetricConflict } from "./labels";

const PACKAGE_SEARCH: SaasPackageCode[] = ["premium", "plus", "free"];

export interface ServiceEdit {
  label: string;
  amountCents: number;
  packages: SaasPackageCode[];
}

export interface AddonEdit {
  stack: "grant" | "add";
  moduleKey: string;
  label?: string;
  /** Só `add`: métrica e quantidade somadas à cota. */
  metric?: string;
  amount?: number;
  /** 042.3a: só `add`; quantas unidades o cliente pode contratar (1..10). */
  maxUnits?: number;
  /** 042.3b: cobra a parte proporcional e libera na hora. */
  immediate?: boolean;
  packages: SaasPricedPackageCode[];
  monthlyCents: number;
  yearlyCents?: number | null;
}

export interface OfferPatch {
  /**
   * `yearlyCents: null` remove o preço anual; ausente mantém o que há. O pacote
   * `null` tira o preço dele — só o Basic (`free`) pode: volta a ser gratuito.
   */
  pricing?: Partial<
    Record<
      SaasPricedPackageCode,
      { monthlyCents: number; yearlyCents?: number | null } | null
    >
  >;
  /** Recursos extras: definição completa por chave, ou `null` para remover. */
  addons?: Record<string, AddonEdit | null>;
  /** Serviços de cobrança única (029.4): definição por chave, ou `null`. */
  services?: Record<string, ServiceEdit | null>;
  /** Itens do pacote: módulos incluídos e excluídos (aplicados antes das cotas). */
  modules?: Partial<
    Record<SaasPackageCode, { add?: string[]; remove?: string[] }>
  >;
  /** pacote → módulo → métrica → cota. */
  limits?: Partial<
    Record<SaasPackageCode, Record<string, Record<string, number>>>
  >;
}

export interface ApplyOfferOptions {
  /** Etapa do preço da versão nova. Padrão: a da base, ou `internal_test`. */
  stage?: "internal_test" | "approved";
  /**
   * Produto da oferta (Feature-043). Com ele, módulo que nenhum pacote tem
   * ainda sai da definição-modelo do catálogo do produto. Sem ele, como antes.
   */
  productKey?: string;
}

export function applyOfferPatch(
  base: OfferSnapshot,
  patch: OfferPatch,
  options: ApplyOfferOptions = {},
): OfferSnapshot {
  const next = structuredClone(base) as OfferSnapshot;
  const wanted = options.stage;

  if (base.pricing?.stage === "approved" && wanted !== "approved") {
    // Uma versão aprovada só dá origem a outra aprovada: nada de voltar a
    // "teste" em silêncio nem de mexer em preço sem a confirmação comercial.
    if (
      (patch.pricing && Object.keys(patch.pricing).length > 0) ||
      (patch.addons && Object.keys(patch.addons).length > 0) ||
      (patch.services && Object.keys(patch.services).length > 0)
    ) {
      throw new SaasCatalogError(
        "PRICING_INVALID",
        "preço aprovado só é alterado numa nova versão aprovada, com confirmação",
      );
    }
    if (wanted === "internal_test") {
      throw new SaasCatalogError(
        "PRICING_INVALID",
        "preço aprovado não volta para teste",
      );
    }
  }

  if (patch.pricing && Object.keys(patch.pricing).length > 0) {
    const packages: Partial<Record<SaasPricedPackageCode, PackagePrice>> = {
      ...(base.pricing?.packages ?? {}),
    };
    for (const [code, edit] of Object.entries(patch.pricing) as [
      SaasPricedPackageCode,
      { monthlyCents: number; yearlyCents?: number | null } | null,
    ][]) {
      if (edit === null) {
        if (code !== "free") {
          throw new SaasCatalogError(
            "PRICING_INVALID",
            "só o Basic pode voltar a ser gratuito; Plus e Premium sempre têm preço",
          );
        }
        delete packages.free;
        continue;
      }
      const price: PackagePrice = { monthlyCents: edit.monthlyCents };
      const yearly =
        edit.yearlyCents === undefined
          ? packages[code]?.yearlyCents
          : edit.yearlyCents;
      if (yearly != null) price.yearlyCents = yearly;
      packages[code] = price;
    }
    const pricing: OfferPricing = {
      stage: wanted ?? base.pricing?.stage ?? "internal_test",
      currency: "BRL",
      packages,
      ...(base.pricing?.addons ? { addons: base.pricing.addons } : {}),
    };
    next.pricing = pricing;
  }

  if (patch.addons && Object.keys(patch.addons).length > 0) {
    if (!next.pricing) {
      throw new SaasCatalogError(
        "PRICING_INVALID",
        "defina o preço dos planos antes de criar recursos extras",
      );
    }
    const addons: NonNullable<OfferPricing["addons"]> = {
      ...(next.pricing.addons ?? {}),
    };
    for (const [key, edit] of Object.entries(patch.addons)) {
      if (edit === null) {
        if (!addons[key]) {
          throw new SaasCatalogError(
            "PRICING_INVALID",
            `o recurso extra ${key} não existe nesta versão`,
          );
        }
        delete addons[key];
        continue;
      }
      const addon: AddonOffer = {
        stack: edit.stack,
        moduleKey: edit.moduleKey,
        packages: [...edit.packages],
        monthlyCents: edit.monthlyCents,
      };
      if (
        edit.stack === "add" &&
        addonLabelMetricConflict(edit.label, edit.metric)
      ) {
        throw new SaasCatalogError(
          "PRICING_INVALID",
          `o nome do recurso extra ${key} fala de um recurso diferente do que ele soma (${edit.metric}); corrija o nome ou a métrica`,
        );
      }
      if (edit.label) addon.label = edit.label;
      if (edit.immediate) addon.immediate = true;
      if (edit.yearlyCents != null) addon.yearlyCents = edit.yearlyCents;
      if (edit.stack === "add") {
        addon.metric = edit.metric;
        addon.amount = edit.amount;
        if (edit.maxUnits !== undefined) addon.maxUnits = edit.maxUnits;
      } else {
        const source =
          PACKAGE_SEARCH.map((code) =>
            base.packages[code].find((m) => m.key === edit.moduleKey),
          ).find((m) => m !== undefined) ??
          (options.productKey
            ? catalogModuleTemplate(options.productKey, edit.moduleKey)
            : undefined);
        if (!source) {
          throw new SaasCatalogError(
            "PRICING_INVALID",
            `o módulo ${edit.moduleKey} não existe em nenhum pacote desta versão`,
          );
        }
        addon.module = structuredClone(source);
      }
      addons[key] = addon;
    }
    if (Object.keys(addons).length > 0) next.pricing.addons = addons;
    else delete next.pricing.addons;
  }

  if (patch.services && Object.keys(patch.services).length > 0) {
    if (!next.pricing) {
      throw new SaasCatalogError(
        "PRICING_INVALID",
        "defina o preço dos planos antes de criar serviços",
      );
    }
    const services: NonNullable<OfferPricing["services"]> = {
      ...(next.pricing.services ?? {}),
    };
    for (const [key, edit] of Object.entries(patch.services)) {
      if (edit === null) {
        if (!services[key]) {
          throw new SaasCatalogError(
            "PRICING_INVALID",
            `o serviço ${key} não existe nesta versão`,
          );
        }
        delete services[key];
        continue;
      }
      services[key] = {
        label: edit.label,
        amountCents: edit.amountCents,
        packages: [...edit.packages],
      };
    }
    if (Object.keys(services).length > 0) next.pricing.services = services;
    else delete next.pricing.services;
  }

  if (wanted && next.pricing) next.pricing.stage = wanted;
  if (wanted === "approved") {
    const priced = next.pricing?.packages;
    if (!priced?.plus || !priced.premium) {
      throw new SaasCatalogError(
        "PRICING_INVALID",
        "preço comercial exige Plus e Premium com valor mensal",
      );
    }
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
      const source =
        PACKAGE_ORDER.filter((code) => code !== pkg)
          .map((code) => base.packages[code].find((m) => m.key === key))
          .find((m) => m !== undefined) ??
        (options.productKey
          ? catalogModuleTemplate(options.productKey, key)
          : undefined);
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
  const result = parseOfferSnapshot(JSON.parse(JSON.stringify(next)));
  // O painel só manda o que mudou: sem olhar o resultado inteiro, um extra
  // errado passaria de versão em versão.
  if (options.productKey) {
    const issues = auditAddons(result, options.productKey);
    if (issues.length > 0) {
      throw new SaasCatalogError(
        "PRICING_INVALID",
        `corrija os recursos extras antes de publicar: ${issues.map((i) => i.message).join("; ")}`,
      );
    }
  }
  return result;
}

/** Resumo legível do que mudou, para a trilha e para a confirmação da tela. */
export function describeOfferChanges(
  before: OfferSnapshot,
  after: OfferSnapshot,
): string[] {
  const changes: string[] = [];
  if (before.pricing?.stage !== after.pricing?.stage) {
    changes.push(
      `etapa do preço: ${before.pricing?.stage ?? "—"} → ${after.pricing?.stage ?? "—"}`,
    );
  }
  for (const code of ["free", "plus", "premium"] as const) {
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
  const beforeServices = before.pricing?.services ?? {};
  const afterServices = after.pricing?.services ?? {};
  for (const key of new Set([
    ...Object.keys(beforeServices),
    ...Object.keys(afterServices),
  ])) {
    const a = beforeServices[key];
    const b = afterServices[key];
    if (!a) changes.push(`serviço ${key}: novo (${b?.amountCents})`);
    else if (!b) changes.push(`serviço ${key}: removido`);
    else if (JSON.stringify(a) !== JSON.stringify(b)) {
      changes.push(`serviço ${key}: alterado`);
    }
  }
  const beforeAddons = before.pricing?.addons ?? {};
  const afterAddons = after.pricing?.addons ?? {};
  for (const key of new Set([
    ...Object.keys(beforeAddons),
    ...Object.keys(afterAddons),
  ])) {
    const a = beforeAddons[key];
    const b = afterAddons[key];
    if (!a) changes.push(`extra ${key}: novo (${b?.monthlyCents})`);
    else if (!b) changes.push(`extra ${key}: removido`);
    else if (JSON.stringify(a) !== JSON.stringify(b)) {
      changes.push(`extra ${key}: alterado`);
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
