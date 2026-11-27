/**
 * Tipos do módulo Propostas (Gerador de Proposta) — LeadForge OS Fase 3.
 */

import type { Proposal, ProposalStatus } from "@prisma/client";
import type { CommercialTermsV2 } from "./commercial-terms";
import type { BillingPlanV2 } from "./billing-plan";

export type { ProposalStatus };
import type { ProposalBillingStatus } from "./billing-status";

export const PROPOSAL_STATUSES: ProposalStatus[] = [
  "DRAFT",
  "SENT",
  "VIEWED",
  "ACCEPTED",
  "COMPLETED",
  "REJECTED",
  "EXPIRED",
  "CANCELLED",
];

/**
 * Rótulos do fluxo comercial. Os valores gravados seguem em inglês (contrato
 * com o banco e com o código existente); a tradução para os nomes do fluxo —
 * AGUARDANDO_ACEITE, CONCLUÍDA — vive aqui, em um lugar só. SENT e VIEWED são
 * os dois estados de "aguardando aceite": muda só se o cliente já abriu o link.
 */
export const PROPOSAL_STATUS_LABELS: Record<ProposalStatus, string> = {
  DRAFT: "Rascunho",
  SENT: "Enviada (aguardando aceite)",
  VIEWED: "Visualizada (aguardando aceite)",
  ACCEPTED: "Aceita",
  REJECTED: "Recusada",
  EXPIRED: "Vencida",
  COMPLETED: "Concluída",
  CANCELLED: "Cancelada",
};

/** Item congelado na proposta (snapshot de nome + preço). */
export interface ProposalDeliverable {
  title: string;
  description?: string | null;
}

export interface ProposalItem {
  kind: "service" | "combo" | "addon";
  refId: string;
  name: string;
  price: number;
  /** Multiplicador da linha (default 1 quando ausente — itens antigos, de
   *  antes da Fase 9, nunca tiveram quantidade). Total da linha = price × qty. */
  quantity?: number;
  description?: string | null;
  audience?: string | null;
  recurrence?: string | null;
  billingType?: "RECURRING" | "ONE_TIME";
  setupPrice?: number | null;
  deliverables?: ProposalDeliverable[];
  /** Recursos incluídos na linha, sem custo ou margem internos. */
  includedAddons?: ProposalAddonSnapshot[];
  externalAddonId?: string;
  featureKey?: string;
  sourceType?: "SERVICE" | "COMBO" | "DIRECT";
  sourceId?: string;
  saleBillingPeriod?: "MONTHLY" | "YEARLY" | "ONE_TIME";
}

export interface ProposalAddonSnapshot {
  externalAddonId: string;
  commercialName: string;
  featureKey: string;
  sourceType: "SERVICE" | "COMBO" | "DIRECT";
  sourceId: string;
  saleMode: "INCLUDED" | "OPTIONAL";
  quantity: number;
  saleBillingPeriod: "MONTHLY" | "YEARLY" | "ONE_TIME";
}

/** Também aceita propostas antigas que só gravaram a recorrência no snapshot. */
export function isRecurringProposalItem(item?: ProposalItem): boolean {
  return item?.billingType === "RECURRING" || Boolean(item?.recurrence);
}

/** true quando PELO MENOS UM item da proposta é recorrente (Fase 9: propostas
 *  podem misturar recorrente + avulso — o contrato nasce se qualquer item
 *  exigir, mesmo que outros sejam avulsos). */
export function hasAnyRecurringItem(items: ProposalItem[]): boolean {
  return items.some((item) => isRecurringProposalItem(item));
}

/** Total da linha (preço unitário × quantidade, qty ausente = 1). */
export function proposalItemLineTotal(item: ProposalItem): number {
  const qty = item.quantity && item.quantity > 0 ? item.quantity : 1;
  return item.price * qty;
}

export interface ProposalDTO
  extends Omit<
    Proposal,
    | "discount"
    | "total"
    | "items"
    | "validUntil"
    | "calculationSnapshot"
    | "commercialTermsSnapshot"
    | "billingPlanVersion"
    | "contractTermMonths"
    | "recurringCadenceMonths"
    | "setupInstallmentCount"
    | "setupInstallmentCadenceMonths"
    | "approvedAt"
    | "realizedHours"
    | "realizedCost"
    | "acceptedAt"
    // Hotfix final PR 8 (item 3/4): bookkeeping interno da expiração
    // (nunca exposto a nenhum DTO — nem painel, nem link público; só lido
    // direto da row do Prisma em expireProposalById). Omitir aqui SOZINHO
    // não bastava — `toProposalDTO` também precisa desestruturar os dois
    // campos FORA do `...rest` (bug real pego na revisão: TypeScript não
    // checa excesso de propriedade em spread, então o campo continuava
    // vazando em runtime mesmo com o tipo dizendo que não existia).
    | "expirationEffectsAppliedAt"
    | "expirationEffectsClaimedAt"
    | "createdAt"
    | "updatedAt"
    | "deletedAt"
  > {
  discount: number | null;
  total: number;
  items: ProposalItem[];
  validUntil: string | null;
  // Precifica Fase 4: retrato do cálculo (null = proposta manual).
  calculationSnapshot: QuoteCalculationSnapshot | null;
  billingPlanVersion?: number | null;
  contractTermMonths?: number | null;
  recurringCadenceMonths?: number | null;
  setupInstallmentCount?: number | null;
  setupInstallmentCadenceMonths?: number | null;
  commercialTermsSnapshot?: CommercialTermsV2 | null;
  approvedAt: string | null;
  // Precifica Fase 5: horas/custos realizados (null = não apurado).
  realizedHours: number | null;
  realizedCost: number | null;
  // Precifica Fase 7: auditoria do aceite público (§13).
  acceptedAt: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  clientName?: string | null;
  clientWhatsapp?: string | null;
  dealTitle?: string | null;
  /**
   * Pendência do contrato gerado no aceite (cliente sem e-mail válido, falha
   * no envio). Presente só na resposta do aceite — não é campo persistido; o
   * histórico completo fica na trilha (CommercialFlowEvent).
   */
  contractWarning?: string;
  /**
   * Próximo passo do cliente após o aceite (pagar, assinar o contrato ou
   * nada). Só na resposta do aceite — derivado do estado real, não persistido.
   * `url` é caminho relativo com token público, nunca id interno.
   */
  nextStep?: {
    kind: "PAYMENT" | "SIGN_CONTRACT" | "NONE";
    url: string | null;
  };
  /** Rótulo derivado (Feature-062). Não é um status gravado. */
  journeyLabel?: string | null;
}

/**
 * Projeção PANEL-ONLY do DTO (revisão final PR #266, blocker 1): o
 * `ProposalDTO` base NUNCA carrega `Client.email` — ele é o mesmo objeto
 * devolvido por `getProposalByShareToken`/`markSentByShareToken`/
 * `markViewedByShareToken`/`markExpiredIfPastDue`, que alimentam a página
 * pública (`/proposta/[token]`) e são serializados direto pro componente
 * "use client" `ProposalResponse`. `ProposalPanelDTO` só existe nos caminhos
 * comprovadamente autenticados do painel (`getProposal`, `listProposals`,
 * `ensureProposalShareToken`) — nunca usar este tipo em nada que alimente a
 * rota pública de compartilhamento.
 */
export interface ProposalPanelDTO extends ProposalDTO {
  clientEmail: string | null;
  /**
   * Cobrança inicial (da Invoice existente) e assinatura do contrato — só em
   * propostas ACEITAS/CONCLUÍDAS (FIX.12). Nunca no DTO público.
   */
  billingStatus?: ProposalBillingStatus;
}

/**
 * Retrato congelado do cálculo (§23.3). Estrutura reduzida do resultado da
 * simulação — o que precisa aparecer no detalhamento interno e ser preservado.
 */
export interface QuoteCalculationSnapshot {
  hours: number;
  hourlyCost: number;
  totalCost: number;
  prices: { minimo: number; recomendado: number; premium: number };
  margins: { minima: number; padrao: number; premium: number };
  taxRate: number;
  commission: number;
  financialFee?: number;
  slaPct: number;
  selectedTier: "minimo" | "recomendado" | "premium";
  selectedPrice: number;
  discount: number;
  finalPrice: number;
  effectiveMargin: number;
  requiresApproval: boolean;
  context: {
    areaName: string | null;
    complexityName: string | null;
    slaName: string | null;
    paymentName?: string | null;
    baseCostPerHour: number;
  };
}

/** Uma versão congelada da proposta (§24). */
export interface ProposalVersionDTO {
  id: string;
  proposalId: string;
  version: number;
  snapshot: {
    title: string;
    total: number;
    discount: number | null;
    status: ProposalStatus;
    items: ProposalItem[];
    calculationSnapshot: QuoteCalculationSnapshot | null;
    billingPlanVersion?: number | null;
    contractTermMonths?: number | null;
    recurringCadenceMonths?: number | null;
    setupInstallmentCount?: number | null;
    setupInstallmentCadenceMonths?: number | null;
    commercialTermsSnapshot?: CommercialTermsV2 | null;
    billingPlan?: BillingPlanV2 | null;
  };
  createdAt: string;
  proposalTitle?: string;
}

export interface ProposalListFilters {
  q?: string;
  status?: ProposalStatus;
  dealId?: string;
  /** Feature-045.4: paginação (padrão 20, teto 100 — `lib/shared/pagination`). */
  page?: number;
  pageSize?: number;
}
