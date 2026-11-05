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

export const ERP_OFFER_DRAFT_V1: CommercialOfferVersion = {
  id: "erp-draft-v1",
  productKey: "erp_juridico",
  limitsApproved: false,
  packages: {
    free: [essencial(1), processos(30), documentos(2)],
    plus: [essencial(5), processos(300), documentos(20), honorarios],
    premium: [essencial(20), processos(2_000), documentos(100), honorarios],
  },
  promotion: {
    durationDays: 90,
    modules: [essencial(20), processos(2_000), documentos(100), honorarios],
  },
};

/** Módulo avulso de exemplo. Não está no Free. */
export const FLOW_PROJECTS_ADDON: CatalogModule = {
  key: "flow.projetos",
  features: ["task", "approval"],
  write: true,
  limits: {},
};
