/**
 * Catálogo das ferramentas Bolten como recursos externos (`ExternalAddon`).
 *
 * Modelo Repasse (decisão do proprietário, 2026-10-07): a Bolten cobra da
 * LeadForge um valor mínimo por ferramenta em uso. Esse valor é CUSTO
 * operacional da agência e vira o `costAmount` do add-on. O preço de venda ao
 * cliente sai da margem ou do preço manual do add-on (ou do preço do combo),
 * nunca deste arquivo. Ver docs/architecture/bolten.md ("Catálogo e
 * entitlements").
 *
 * O que é estrutural fica aqui, no código: a lista FECHADA de `featureKey`, o
 * que `quantity` conta e o modo de cobrança de cada ferramenta (mesmo padrão
 * de `presets.ts`). O que é configurável fica no banco e o admin ajusta pela
 * tela: custo, margem, preço manual, nome comercial e ativação.
 *
 * Unidade: o enum `ExternalAddonCapacityUnit` não tem PROJECT, e não é
 * preciso criar. Um projeto Bolten pertence a exatamente um cliente (índice
 * `ClientIntegration_bolten_project_key`, PR 2), então "por projeto" é "por
 * cliente": `PER_CLIENT_MONTHLY`, unidade CLIENT. O CRM é por usuário:
 * `PER_UNIT_MONTHLY`, unidade SEAT. A unidade NÃO é gravada em
 * `ExternalAddon.capacityUnit`: aquele campo é o teto de um plano compartilhado
 * (Postiz) e a tela o limpa nos outros modos de cobrança.
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import { calculateExternalAddonPricing } from "./pricing";
import { initialCostVersionData } from "./cost-versions";
import type {
  ExternalAddonCapacityUnit,
  ExternalAddonCostBillingMode,
} from "./types";

export const BOLTEN_PROVIDER = "BOLTEN";
export const BOLTEN_FEATURE_PREFIX = "bolten.";

export type BoltenFeatureKey =
  "bolten.crm" | "bolten.ai_agent" | "bolten.conversions" | "bolten.social";

/**
 * Margem inicial dos add-ons semeados — a mesma da migration que semeou
 * Postiz e Umami. É ponto de partida, não decisão comercial: os add-ons
 * nascem inativos e o admin revisa preço e margem antes de ativar.
 */
export const BOLTEN_INITIAL_MARGIN_PERCENT = 30;

export interface BoltenCatalogEntry {
  featureKey: BoltenFeatureKey;
  slug: string;
  internalName: string;
  /** Aparece na proposta do cliente: sem "Bolten" (white label) e sem custo. */
  commercialName: string;
  description: string;
  /** O que a `quantity` do vínculo de combo/serviço e do entitlement conta. */
  unit: Extract<ExternalAddonCapacityUnit, "SEAT" | "CLIENT">;
  costBillingMode: Extract<
    ExternalAddonCostBillingMode,
    "PER_UNIT_MONTHLY" | "PER_CLIENT_MONTHLY"
  >;
  /** Custo de Repasse por unidade, em BRL/mês. Custo da agência, NÃO preço de venda. */
  repasseMonthlyCostBRL: number;
}

export const BOLTEN_CATALOG: readonly BoltenCatalogEntry[] = [
  {
    featureKey: "bolten.crm",
    slug: "bolten-crm",
    internalName: "Bolten CRM",
    commercialName: "CRM (por usuário)",
    description: "Acesso ao CRM, cobrado por usuário.",
    unit: "SEAT",
    costBillingMode: "PER_UNIT_MONTHLY",
    repasseMonthlyCostBRL: 20,
  },
  {
    featureKey: "bolten.ai_agent",
    slug: "bolten-ai-agent",
    internalName: "Bolten Agente de IA",
    commercialName: "Agente de IA",
    description: "Agente de IA, cobrado por projeto.",
    unit: "CLIENT",
    costBillingMode: "PER_CLIENT_MONTHLY",
    repasseMonthlyCostBRL: 60,
  },
  {
    featureKey: "bolten.conversions",
    slug: "bolten-conversions",
    internalName: "Bolten Conversões",
    commercialName: "Conversões",
    description: "Ferramenta de conversões, cobrada por projeto.",
    unit: "CLIENT",
    costBillingMode: "PER_CLIENT_MONTHLY",
    repasseMonthlyCostBRL: 20,
  },
  {
    featureKey: "bolten.social",
    slug: "bolten-social",
    internalName: "Bolten Social",
    commercialName: "Social",
    description: "Ferramenta social, cobrada por projeto.",
    unit: "CLIENT",
    costBillingMode: "PER_CLIENT_MONTHLY",
    repasseMonthlyCostBRL: 10,
  },
];

export function boltenCatalogEntry(
  featureKey: string,
): BoltenCatalogEntry | null {
  return (
    BOLTEN_CATALOG.find((entry) => entry.featureKey === featureKey) ?? null
  );
}

export function isBoltenFeatureKey(
  featureKey: string,
): featureKey is BoltenFeatureKey {
  return boltenCatalogEntry(featureKey) !== null;
}

/** O prefixo `bolten.` é reservado: só as chaves do catálogo podem usá-lo. */
export function usesBoltenNamespace(featureKey: string): boolean {
  return featureKey.startsWith(BOLTEN_FEATURE_PREFIX);
}

export function isBoltenProvider(provider: string): boolean {
  return provider.trim().toUpperCase() === BOLTEN_PROVIDER;
}

/**
 * Linha inicial do add-on: custo de Repasse, inativo, sem preço manual. O
 * preço sugerido sai da margem inicial — e só vale depois que o admin revisar
 * e ativar.
 */
export function boltenExternalAddonCreateData(
  entry: BoltenCatalogEntry,
  scope: { tenantId: string; space: string },
) {
  const pricing = calculateExternalAddonPricing({
    costAmount: entry.repasseMonthlyCostBRL,
    exchangeRateToBRL: 1,
    targetMarginPercent: BOLTEN_INITIAL_MARGIN_PERCENT,
    manualSalePrice: null,
    costBillingMode: entry.costBillingMode,
    capacityUnits: null,
  });
  return {
    tenantId: scope.tenantId,
    space: scope.space,
    internalName: entry.internalName,
    commercialName: entry.commercialName,
    slug: entry.slug,
    description: entry.description,
    provider: BOLTEN_PROVIDER,
    featureKey: entry.featureKey,
    active: false,
    costAmount: entry.repasseMonthlyCostBRL,
    costCurrency: "BRL",
    exchangeRateToBRL: 1,
    costBillingMode: entry.costBillingMode,
    targetMarginPercent: BOLTEN_INITIAL_MARGIN_PERCENT,
    suggestedPrice: pricing.suggestedPrice,
    manualSalePrice: null,
    saleBillingPeriod: "MONTHLY",
    planName: null,
    capacityUnits: null,
    capacityUnit: null,
  } satisfies Prisma.ExternalAddonUncheckedCreateInput;
}

export interface BoltenCatalogSeedResult {
  created: BoltenFeatureKey[];
  existing: BoltenFeatureKey[];
  /** Slug já usado por outro add-on: nada é criado, o admin resolve. */
  slugConflicts: BoltenFeatureKey[];
}

/**
 * Cria no tenant/espaço os add-ons Bolten que ainda não existem. Idempotente:
 * o que já existe (pela featureKey) não é tocado — custo, preço e ativação
 * ajustados pelo admin são preservados. Os uniques (tenant, espaço,
 * featureKey) e (tenant, espaço, slug) são o árbitro final.
 */
export async function ensureBoltenExternalAddons(
  db: Pick<PrismaClient, "externalAddon">,
  scope: { tenantId: string; space: string },
): Promise<BoltenCatalogSeedResult> {
  const result: BoltenCatalogSeedResult = {
    created: [],
    existing: [],
    slugConflicts: [],
  };
  for (const entry of BOLTEN_CATALOG) {
    const byKey = await db.externalAddon.findFirst({
      where: { ...scope, featureKey: entry.featureKey },
      select: { id: true },
    });
    if (byKey) {
      result.existing.push(entry.featureKey);
      continue;
    }
    const bySlug = await db.externalAddon.findFirst({
      where: { ...scope, slug: entry.slug },
      select: { id: true },
    });
    if (bySlug) {
      result.slugConflicts.push(entry.featureKey);
      continue;
    }
    const data = boltenExternalAddonCreateData(entry, scope);
    // Recurso e primeira vigência de custo no mesmo comando (Feature-068.2).
    await db.externalAddon.create({
      data: {
        ...data,
        costVersions: {
          create: initialCostVersionData(
            {
              costAmount: data.costAmount,
              costCurrency: data.costCurrency,
              exchangeRateToBRL: data.exchangeRateToBRL,
              costBillingMode: data.costBillingMode,
              capacityUnits: data.capacityUnits,
            },
            null,
          ),
        },
      },
    });
    result.created.push(entry.featureKey);
  }
  return result;
}
