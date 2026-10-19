/**
 * Provider Framework (PR 5A) — tipos compartilhados.
 *
 * Um "provider" é um sistema externo white-label que a LeadForge revende
 * (conta/projeto/workspace por cliente). O ciclo de vida do cliente continua
 * sendo a ÚNICA autoridade do estado desejado; o provider é efeito colateral:
 * o framework registra o que precisa ser feito lá (API ou operador) e o que já
 * foi aplicado. Nada aqui conhece regra comercial, preço, trial ou checkout.
 */

import type { ProviderAdapter } from "./adapter";

/** O que a LeadForge pode pedir a um provider. Cada uma é opcional. */
export type ProviderCapability =
  | "PROVISION"
  | "SUSPEND"
  | "REACTIVATE"
  | "CANCEL"
  | "READ_STATUS";

/** Quem executa a capability: a LeadForge (API) ou um operador (MANUAL). */
export type ProviderExecution = "API" | "MANUAL";

/** Operações que viram linha na fila (READ_STATUS é leitura, não operação). */
export type ProviderOperationKind =
  | "PROVISION"
  | "SUSPEND"
  | "REACTIVATE"
  | "CANCEL";

export const PROVIDER_OPERATION_KINDS: readonly ProviderOperationKind[] = [
  "PROVISION",
  "SUSPEND",
  "REACTIVATE",
  "CANCEL",
];

/** Modo global DERIVADO das capabilities — nunca persistido como regra. */
export type ProviderDerivedMode = "API" | "MANUAL" | "HYBRID" | "NONE";

/** Como o provider está para o cliente, segundo a última operação aplicada. */
export type ProviderExternalState = "ABSENT" | "ON" | "OFF" | "TERMINATED";

/**
 * O que o ciclo de vida quer do provider.
 *  - `ON` / `OFF` / `TERMINATED`: estado-alvo;
 *  - `KEEP`: o ciclo não pede mudança (mantém como está);
 *  - `null`: cliente fora do ciclo — ninguém está pedindo nada.
 */
export type ProviderDesiredState = "ON" | "OFF" | "TERMINATED" | "KEEP" | null;

export type ProviderOperationCancelReason =
  | "SYSTEM_STALE"
  | "LINK_REMOVED"
  | "BINDING_CHANGED";

/**
 * De onde vem o custo REAL do provider numa competência (5B.2):
 *  - `COMPETENCE_PAYABLE`: a apuração lança UMA conta a pagar por competência,
 *    ancorada na ferramenta `toolName` (Bolten: "Repasse Bolten");
 *  - `SUBSCRIPTION`: a conta já existe no Financeiro (assinatura da ferramenta
 *    `toolName`); a apuração NUNCA lança outra — só concilia com a que existe.
 */
export type ProviderRealCost =
  | { kind: "COMPETENCE_PAYABLE"; toolName: string; category: string }
  | { kind: "SUBSCRIPTION"; toolName: string };

/** Perfil de custo do provider. Sem perfil = "custo não configurado", nunca zero. */
export interface ProviderCostProfile {
  /** Dia em que a conta estava DESLIGADA no provider continua custando? */
  offDaysBillable: boolean;
  realCost: ProviderRealCost;
}

/**
 * Fila própria anterior ao framework (Bolten). `env` é a variável que escolhe
 * quem manda: `legacy` (padrão), `shadow` ou `framework` — ver
 * `legacy-queue.ts`. Enquanto não for `framework`, planner, executor e
 * confirmação do framework ignoram o provider.
 */
export interface ProviderLegacyQueue {
  env: string;
  /** Onde operar o provider enquanto a fila legada manda. */
  hint: string;
}

/** De onde vem o consumo da capacidade (tela de custos externos). */
export type ProviderUsageSource =
  /** Unidades CONTRATADAS (entitlements) de quem tem conta vinculada. */
  | "CONTRACTED_UNITS_OF_LINKED"
  /** Canais configurados no provider (Postiz). */
  | "PROVIDER_CHANNELS";

export interface ProviderDefinition {
  /** Valor de `IntegrationPlatform` (mesma chave de `ClientIntegration`). */
  key: string;
  /** Nome INTERNO; nunca vai ao cliente (white-label). */
  displayName: string;
  /** Execução por capability. Capability ausente = não suportada. */
  capabilities: Partial<Record<ProviderCapability, ProviderExecution>>;
  /** Estado de um vínculo sem nenhuma ação aplicada (premissa do Bolten). */
  boundBaseline: "ON";
  /** Sem CANCEL: desligar (SUSPEND) ou não fazer nada. */
  cancelFallback: "SUSPEND" | "NONE";
  /** Validação do id externo digitado à mão pelo admin (PROVISION manual). */
  externalRef?: { label: string; pattern: RegExp };
  /** Lista fechada de `ExternalAddon.featureKey` aceitas para o provider. */
  featureKeys?: readonly string[];
  /** Texto da pendência humana, por operação (obrigatório se MANUAL). */
  manualInstructions: Partial<Record<ProviderOperationKind, string>>;
  /** Fila própria (Bolten): o framework só a governa em modo `framework`. */
  legacyQueue?: ProviderLegacyQueue;
  /** Fábrica do adapter; obrigatória se alguma capability for API. */
  adapter?: () => ProviderAdapter;
  /** Perfil de custo (5B.2). Ausente = "custo não configurado". */
  cost?: ProviderCostProfile;
  /** Fonte do consumo da capacidade (5B.2.4). Ausente = sem consumo medido. */
  usage?: ProviderUsageSource;
  /**
   * Credencial do provider no servidor (booleano local, sem rede); ausente =
   * a LeadForge não gerencia credencial dele.
   */
  credentialConfigured?: () => boolean;
}
