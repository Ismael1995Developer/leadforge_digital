/**
 * Ciclo de vida do cliente SaaS (PR 4A): estados, etapas do pipeline
 * "Aquisição Digital" que os espelham e a política de prazos — num lugar só.
 *
 * O estado NÃO é gravado em coluna própria: é derivado de teste, faturas,
 * cliente e negócio (`computeCustomerLifecycleState`). A etapa do Deal é só a
 * projeção do estado derivado — o CRM nunca é a fonte da verdade, e arrastar
 * o card não libera nem bloqueia ninguém.
 */

import type { DealStage } from "@prisma/client";

export const CUSTOMER_LIFECYCLE_STATES = [
  "TRIAL",
  "AWAITING_PAYMENT",
  "ACTIVE",
  "GRACE_PERIOD",
  "READ_ONLY",
  "SUSPENDED",
  "CANCELLED",
] as const;

export type CustomerLifecycleState = (typeof CUSTOMER_LIFECYCLE_STATES)[number];

export const LIFECYCLE_STATE_LABELS: Record<CustomerLifecycleState, string> = {
  TRIAL: "Teste 7 dias",
  AWAITING_PAYMENT: "Aguardando pagamento",
  ACTIVE: "Ativo",
  GRACE_PERIOD: "Carência",
  READ_ONLY: "Somente leitura",
  SUSPENDED: "Suspenso",
  CANCELLED: "Cancelado",
};

/** Etapa de entrada do checkout — fora do ciclo derivado (não é um estado). */
export const CHECKOUT_STAGE_SLUG = "checkout_iniciado";

/** Etapa do pipeline "Aquisição Digital" que espelha cada estado. */
export const LIFECYCLE_STAGE_SLUG: Record<CustomerLifecycleState, string> = {
  TRIAL: "teste_7_dias",
  AWAITING_PAYMENT: "aguardando_pagamento",
  ACTIVE: "ativo",
  GRACE_PERIOD: "carencia",
  READ_ONLY: "somente_leitura",
  SUSPENDED: "suspenso",
  CANCELLED: "cancelado",
};

export interface LifecycleStageDefinition {
  slug: string;
  name: string;
  /** Categoria do Deal: cliente pagante é negócio ganho; encerrado é perdido. */
  category: DealStage;
  order: number;
}

/**
 * As 8 etapas do pipeline, na ordem. `checkout_iniciado` e `teste_7_dias` já
 * existiam (migrations 20260812163000 e 20260831135730); as outras 6 vêm da
 * migration 20261008210000_ciclo_vida_etapas, com estes mesmos dados.
 */
export const LIFECYCLE_PIPELINE_STAGES: readonly LifecycleStageDefinition[] = [
  {
    slug: CHECKOUT_STAGE_SLUG,
    name: "Checkout iniciado",
    category: "NEGOTIATION",
    order: 0,
  },
  {
    slug: "teste_7_dias",
    name: "Teste 7 dias",
    category: "NEGOTIATION",
    order: 1,
  },
  {
    slug: "aguardando_pagamento",
    name: "Aguardando pagamento",
    category: "NEGOTIATION",
    order: 2,
  },
  { slug: "ativo", name: "Ativo", category: "WON", order: 3 },
  { slug: "carencia", name: "Carência", category: "WON", order: 4 },
  {
    slug: "somente_leitura",
    name: "Somente leitura",
    category: "WON",
    order: 5,
  },
  { slug: "suspenso", name: "Suspenso", category: "WON", order: 6 },
  { slug: "cancelado", name: "Cancelado", category: "LOST", order: 7 },
];

/**
 * Prazos do ciclo — fonte única. Contagem em dias de calendário a partir do
 * vencimento da fatura (D = dia do vencimento).
 *
 * Relação com a regra antiga de 15 dias (`BILLING_BLOCK_GRACE_DAYS`, em
 * lib/cobranca): ela continua valendo para TODO cliente fora deste ciclo
 * (contratos da agência, Ultratech) — liga `billingBlocked` em D+16, o que
 * pausa recorrentes e trava proposta/contrato/fatura nova. Para o cliente do
 * ciclo, `billingBlocked` liga antes, ao entrar em SUSPENDED (D+6 ou D+3 no
 * cliente novo); a regra de 15 dias vira no-op para ele (já bloqueado).
 */
export const LIFECYCLE_POLICY = {
  /** Teste grátis padrão quando o pacote não define `trialDays`. */
  defaultTrialDays: 7,
  /** Vencimento da 1ª cobrança, contado da emissão (no fluxo normal, o fim do
   *  teste; com o agendador fora do ar, o dia em que ela sai). */
  firstChargeDueDays: 3,
  /** Cliente novo (nunca pagou): sem carência. */
  newCustomer: { readOnlyFromDay: 1, suspendedFromDay: 3 },
  /** Cliente que já pagou: D+1 a D+3 carência, D+4 somente leitura, D+6 suspenso. */
  activeCustomer: { graceFromDay: 1, readOnlyFromDay: 4, suspendedFromDay: 6 },
  /**
   * Teste LEGADO (sem o marco `lifecycle.trial_started`, anterior a esta
   * automação) encerrado há mais que isto quando o ciclo o encontra não gera
   * cobrança nem e-mail sozinho: vai para "Aguardando pagamento" com próxima
   * ação para a equipe. Teste novo (com o marco) sempre gera.
   */
  staleTrialMaxLagDays: 3,
  /**
   * Recorrência do cliente SaaS (PR 4C.1). A próxima fatura só nasce a
   * `generationLeadDays` do vencimento; e nunca nasce vencida nem colada: se
   * o vencimento de calendário está a menos de `minDaysToDue` dias (cliente
   * reativado, pago em atraso), só aquela fatura vence em hoje + mínimo.
   */
  recurrence: { generationLeadDays: 7, minDaysToDue: 3 },
} as const;

/** Fuso padrão da operação para contar dias (CompanyInfo.timezone). */
export const DEFAULT_LIFECYCLE_TIMEZONE = "America/Sao_Paulo";

/** Ação manual na Bolten preparada para a fila do PR 4B — nunca executada aqui. */
export type BoltenManualAction = "DEACTIVATE_PROJECT" | "REACTIVATE_PROJECT";
