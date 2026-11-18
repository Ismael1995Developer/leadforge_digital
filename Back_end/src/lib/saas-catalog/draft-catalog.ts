/**
 * Rascunho do catálogo. Limites copiados da matriz de planejamento e
 * ainda não aprovados (D6). Não usar como preço de produção.
 */

import type { CatalogModule, CommercialOfferVersion } from "./types";

const crm = (openDeals: number, write = true): CatalogModule => ({
  key: "flow.crm",
  features: ["deal", "pipeline", "contact"],
  write,
  limits: { openDeals },
});

const whatsapp = (
  connections: number,
  conversationsPerMonth: number,
): CatalogModule => ({
  key: "flow.whatsapp",
  features: ["inbox", "connection", "history"],
  write: true,
  limits: { connections, conversationsPerMonth },
});

const templates: CatalogModule = {
  key: "flow.templates",
  features: ["messageTemplate"],
  write: true,
  limits: {},
};

const marketing = (write: boolean): CatalogModule => ({
  key: "flow.marketing",
  features: ["editorialCalendar"],
  write,
  limits: {},
});

export const FLOW_OFFER_DRAFT_V1: CommercialOfferVersion = {
  id: "flow-draft-v1",
  productKey: "leadforge_flow",
  limitsApproved: false,
  packages: {
    free: [crm(50), whatsapp(1, 200), templates],
    plus: [crm(500), whatsapp(2, 2_000), templates, marketing(false)],
    premium: [crm(5_000), whatsapp(5, 20_000), templates, marketing(true)],
  },
  promotion: {
    durationDays: 90,
    modules: [crm(5_000), whatsapp(5, 20_000), templates, marketing(true)],
  },
};

const essencial = (users: number): CatalogModule => ({
  key: "jur.essencial",
  features: ["client", "agenda"],
  write: true,
  limits: { users },
});

const processos = (activeProcesses: number): CatalogModule => ({
  key: "jur.processos",
  features: ["process", "deadline"],
  write: true,
  limits: { activeProcesses },
});

const documentos = (storageGb: number): CatalogModule => ({
  key: "jur.documentos",
  features: ["document"],
  write: true,
  limits: { storageGb },
});

const honorarios: CatalogModule = {
  key: "jur.financeiro",
  features: ["fee"],
  write: true,
  limits: {},
};

/**
 * Integração com o SIJ (Feature-043): caixa de publicações dos tribunais pela
 * OAB. Incluída no Plus e no Premium; no Basic, extra (`stack: grant`).
 */
const sij: CatalogModule = {
  key: "jur.sij",
  features: ["court_publication"],
  write: true,
  limits: {},
};

export const ERP_OFFER_DRAFT_V1: CommercialOfferVersion = {
  id: "erp-draft-v1",
  productKey: "erp_juridico",
  limitsApproved: false,
  packages: {
    free: [essencial(1), processos(30), documentos(2)],
    plus: [essencial(5), processos(300), documentos(20), honorarios, sij],
    premium: [
      essencial(20),
      processos(2_000),
      documentos(100),
      honorarios,
      sij,
    ],
  },
  promotion: {
    durationDays: 90,
    modules: [
      essencial(20),
      processos(2_000),
      documentos(100),
      honorarios,
      sij,
    ],
  },
};

/**
 * Definição-modelo de um módulo do produto (Feature-043): a mesma do
 * rascunho, para o Master incluir num plano um módulo que nenhum pacote da
 * versão publicada tem ainda (ex.: o SIJ em versões anteriores à 043). Puro.
 */
export function catalogModuleTemplate(
  productKey: string,
  moduleKey: string,
): CatalogModule | undefined {
  const found = draftModulesOf(productKey).find((m) => m.key === moduleKey);
  return found ? structuredClone(found) : undefined;
}

/**
 * Cotas que só existem por extra (Feature-042): o pacote não as define e o
 * extra `add` soma. Ex.: OABs do DJEN (1 inclusa fixa na ponte, +1 por extra).
 */
const ADDON_ONLY_METRICS: Record<
  string,
  { moduleKey: string; metric: string }[]
> = {
  erp_juridico: [{ moduleKey: "jur.processos", metric: "djenOabs" }],
};

/** Cotas de extra do produto (Feature-042). Puro. */
export function addonOnlyMetrics(
  productKey: string,
): { moduleKey: string; metric: string }[] {
  return (ADDON_ONLY_METRICS[productKey] ?? []).map((m) => ({ ...m }));
}

/** Chaves de todos os módulos do catálogo-modelo do produto. Puro. */
export function catalogModuleKeys(productKey: string): string[] {
  return [...new Set(draftModulesOf(productKey).map((m) => m.key))];
}

/** Módulos do rascunho do produto, do pacote mais completo para o menor. */
function draftModulesOf(productKey: string): CatalogModule[] {
  const draft =
    productKey === "erp_juridico"
      ? ERP_OFFER_DRAFT_V1
      : productKey === "leadforge_flow"
        ? FLOW_OFFER_DRAFT_V1
        : null;
  if (!draft) return [];
  return [
    ...draft.packages.premium,
    ...draft.packages.plus,
    ...draft.packages.free,
    ...(draft.promotion?.modules ?? []),
  ];
}

/** Módulo avulso de exemplo. Não está no Free. */
export const FLOW_PROJECTS_ADDON: CatalogModule = {
  key: "flow.projetos",
  features: ["task", "approval"],
  write: true,
  limits: {},
};
