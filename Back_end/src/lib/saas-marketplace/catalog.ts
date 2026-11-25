/**
 * Catálogo administrativo do Marketplace.
 *
 * Preço, cota e versão comercial continuam na oferta publicada
 * (`SaasOfferVersion`). Esta projeção não cria cobrança, não lê custo interno
 * e não trata cota 0 como ilimitado. Contratação por esta tela permanece
 * desligada até a validação financeira.
 */

import { SAAS_PACKAGE_LABEL } from "@backend/lib/saas-catalog/labels";
import type { SaasPackageCode } from "@backend/lib/saas-catalog/types";

export const MARKETPLACE_CONTRACTING_ENABLED = false;

export type MarketplaceProductKey = "erp_juridico" | "leadforge_flow";

export type MarketplaceAvailability =
  | "rascunho"
  | "teste_interno"
  | "publicado"
  | "incluido";

export interface MarketplaceDraft {
  key: string;
  name: string;
  category: string;
  summary: string;
  productKey: MarketplaceProductKey;
}

/** Rascunho inicial. Sem preço e sem função jurídica implementada. */
export const MARKETPLACE_DRAFTS: readonly MarketplaceDraft[] = [
  draft("legal.calculator", "Calculadora Jurídica", "Ferramentas jurídicas"),
  draft("legal.documents", "Documentos Inteligentes", "Gestão de documentos"),
  draft(
    "legal.ai_assistant",
    "Assistente Jurídico IA",
    "Inteligência artificial",
  ),
  draft("crm.client_portal", "Portal do Cliente", "Relacionamento"),
  draft("crm.advanced", "CRM Jurídico Pro", "Relacionamento"),
  draft(
    "legal.monitoring_pro",
    "Monitoramento Processual Avançado",
    "Monitoramento",
  ),
  draft("legal.labor", "LegisPro Trabalhista", "Especialidades jurídicas"),
  draft(
    "legal.social_security",
    "LegisPro Previdenciário",
    "Especialidades jurídicas",
  ),
  draft(
    "legal.family",
    "LegisPro Família e Sucessões",
    "Especialidades jurídicas",
  ),
  draft(
    "legal.real_estate",
    "LegisPro Imobiliário",
    "Especialidades jurídicas",
  ),
  draft("finance.advanced", "Financeiro Pro", "Gestão financeira"),
  draft("automation.workflows", "Automação Jurídica", "Automação"),
  draft("legal.signature", "Assinatura Eletrônica", "Gestão de documentos"),
  draft(
    "legal.document_analysis",
    "Análise de Documentos",
    "Inteligência artificial",
  ),
  draft(
    "legal.case_law",
    "Pesquisa de Jurisprudência",
    "Ferramentas jurídicas",
  ),
  draft("integration.whatsapp", "WhatsApp Jurídico", "Integrações"),
  draft("crm.scheduling", "Agendamento Online", "Produtividade"),
  draft("storage.extra", "Armazenamento adicional", "Armazenamento"),
  draft("users.extra", "Usuários adicionais", "Produtividade"),
  draft("monitoring.packs", "Pacotes de monitoramento", "Monitoramento"),
];

function draft(key: string, name: string, category: string): MarketplaceDraft {
  return {
    key,
    name,
    category,
    summary:
      "Rascunho de catálogo. A função ainda não está disponível para contratação.",
    productKey: "erp_juridico",
  };
}

export interface OfferModuleSlice {
  moduleKey: string;
  limits: Record<string, number>;
}

export interface OfferAddonSlice {
  moduleKey: string;
  label?: string;
  metric?: string;
  amount?: number;
  packages: string[];
  monthlyCents: number;
  yearlyCents: number | null;
}

export interface OfferSlice {
  pricingStage: "internal_test" | "approved" | null;
  packages: Record<SaasPackageCode, OfferModuleSlice[]>;
  addons: Record<string, OfferAddonSlice>;
}

export interface AdminModuleRow {
  key: string;
  name: string;
  category: string;
  availability: MarketplaceAvailability;
  purchasable: boolean;
  monthlyCents: number | null;
  yearlyCents: number | null;
  /** Preço que pode aparecer no Marketplace. Teste interno nunca entra. */
  publicPrice: boolean;
  plans: string[];
  limitLabel: string;
}

export interface MarketplaceIndicators {
  total: number;
  published: number;
  drafts: number;
  internalTest: number;
  included: number;
  contractingEnabled: false;
}

const PACKAGE_ORDER: SaasPackageCode[] = ["free", "plus", "premium"];

export function limitLabel(limits: Record<string, number>): string {
  const entries = Object.entries(limits);
  if (entries.length === 0) return "Sem cota publicada nesta versão";
  return entries
    .map(([metric, amount]) =>
      amount === 0 ? `${metric}: 0 (não incluído)` : `${metric}: ${amount}`,
    )
    .join(" · ");
}

export function projectAdminModules(input: {
  productKey: MarketplaceProductKey;
  offer: OfferSlice | null;
  names?: Record<string, string>;
}): AdminModuleRow[] {
  const names = input.names ?? {};
  const offer = input.offer;
  const approved = offer?.pricingStage === "approved";
  const rows: AdminModuleRow[] = [];
  const seen = new Set<string>();

  if (offer) {
    const byModule = new Map<
      string,
      { plans: string[]; limits: Record<string, number> }
    >();
    for (const code of PACKAGE_ORDER) {
      for (const item of offer.packages[code] ?? []) {
        const current = byModule.get(item.moduleKey) ?? {
          plans: [],
          limits: item.limits,
        };
        current.plans.push(SAAS_PACKAGE_LABEL[code]);
        if (code === "premium") current.limits = item.limits;
        byModule.set(item.moduleKey, current);
      }
    }
    for (const [moduleKey, info] of byModule) {
      seen.add(moduleKey);
      rows.push({
        key: moduleKey,
        name: names[moduleKey] ?? moduleKey,
        category: "Incluído no plano",
        availability: approved ? "incluido" : "teste_interno",
        purchasable: false,
        monthlyCents: null,
        yearlyCents: null,
        publicPrice: false,
        plans: info.plans,
        limitLabel: limitLabel(info.limits),
      });
    }
    for (const [key, addon] of Object.entries(offer.addons)) {
      seen.add(key);
      const publicPrice = approved && addon.monthlyCents > 0;
      rows.push({
        key,
        name: addon.label ?? names[addon.moduleKey] ?? key,
        category: "Complemento",
        availability: approved ? "publicado" : "teste_interno",
        purchasable: false,
        monthlyCents: publicPrice ? addon.monthlyCents : null,
        yearlyCents: publicPrice ? addon.yearlyCents : null,
        publicPrice,
        plans: addon.packages.map(
          (code) => SAAS_PACKAGE_LABEL[code as SaasPackageCode] ?? code,
        ),
        limitLabel:
          addon.metric && addon.amount != null
            ? limitLabel({ [addon.metric]: addon.amount })
            : "Módulo avulso, sem cota própria",
      });
    }
  }

  if (input.productKey === "erp_juridico") {
    for (const item of MARKETPLACE_DRAFTS) {
      if (seen.has(item.key)) continue;
      rows.push({
        key: item.key,
        name: item.name,
        category: item.category,
        availability: "rascunho",
        purchasable: false,
        monthlyCents: null,
        yearlyCents: null,
        publicPrice: false,
        plans: [],
        limitLabel: "Ainda sem cota publicada",
      });
    }
  }

  return rows;
}

export function summarizeModules(
  rows: readonly AdminModuleRow[],
): MarketplaceIndicators {
  return {
    total: rows.length,
    published: rows.filter((row) => row.availability === "publicado").length,
    drafts: rows.filter((row) => row.availability === "rascunho").length,
    internalTest: rows.filter((row) => row.availability === "teste_interno")
      .length,
    included: rows.filter((row) => row.availability === "incluido").length,
    contractingEnabled: MARKETPLACE_CONTRACTING_ENABLED,
  };
}
