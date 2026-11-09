/**
 * Motor de direitos e cotas (Feature-017.1) — tipos.
 *
 * Interno, puro e em MODO SOMBRA: calcula a decisão e a devolve. Não lê banco,
 * não chama serviço externo, não grava, não registra log e não está ligado a
 * nenhuma rota, guard, job ou gateway. O resolvedor do Ciclo 5
 * (`saas-catalog/resolve.ts`) continua a única fonte do direito; este módulo só
 * o APLICA a uma operação. Nenhuma regra comercial é repetida aqui.
 */

import type { EffectiveRights } from "../saas-catalog/types";

/**
 * O que a operação faz com o dado. `create` inclui reabrir e restaurar (tudo
 * que aumenta consumo). `delete` é exclusão lógica (`deletedAt`).
 */
export type OperationKind = "read" | "export" | "create" | "update" | "delete";

export const OPERATION_KINDS: readonly OperationKind[] = [
  "read",
  "export",
  "create",
  "update",
  "delete",
];

declare const TRUSTED: unique symbol;

/** Origem do número: sempre contagem feita pelo servidor, nunca o cliente. */
export type TrustedUsageSource = "db_count" | "storage_sum" | "monthly_ledger";

/**
 * Consumo atual de UMA métrica, medido pelo servidor. Só `trustedUsage()` cria
 * um. Número vindo do navegador (corpo JSON, query, header) não carrega a marca
 * e vira `usage_invalid`.
 */
export interface TrustedUsage {
  readonly [TRUSTED]: true;
  readonly metric: string;
  readonly value: number;
  readonly source: TrustedUsageSource;
}

export interface OperationRequest {
  /** Chave do módulo (`flow.crm`). */
  module: string;
  kind: OperationKind;
  /**
   * Métrica que ESTA operação consome (`openDeals`, `users`...). Só vale para
   * `create`. Métrica de outro módulo ou de outra operação não entra na conta:
   * `automations = 0` não bloqueia criar um contato.
   */
  metric?: string;
  /** Quanto a operação acrescenta à métrica. Inteiro ≥ 1; padrão 1. */
  delta?: number;
  /** Consumo atual de `metric`. Obrigatório quando há `metric`. */
  usage?: TrustedUsage;
}

/**
 * Quem pede. `agency` é o tenant operacional da agência: isento, e o direito
 * SaaS nem é consultado. `saas` traz o direito já resolvido por
 * `loadEffectiveRights`, a organização autorizada pelo servidor
 * (`AuthorizedOrganizationScope`) e o instante (`rightsAsOf`) para o qual o
 * direito foi calculado.
 */
export type EntitlementSubject =
  | { kind: "agency" }
  | {
      kind: "saas";
      organizationId: string;
      rights: EffectiveRights | null;
      rightsAsOf: Date;
    };

export interface AuthorizeOptions {
  /** Relógio da decisão. Injetado para teste e para não depender do sistema. */
  now: Date;
  /** Direito mais velho que isto é recusado (padrão: 5 minutos). */
  maxRightsAgeMs?: number;
}

export const DEFAULT_MAX_RIGHTS_AGE_MS = 5 * 60_000;

export type AllowReason = "agency_exempt" | "allowed";

export type ReadOnlyReason = "read_export_only" | "module_read_only";

export type DenyReason =
  | "invalid_request"
  | "rights_unavailable"
  | "scope_mismatch"
  | "rights_not_effective"
  | "rights_stale"
  | "no_module"
  | "technical_emergency"
  | "technical_block"
  | "metric_not_included"
  | "quota_missing"
  | "quota_invalid"
  | "quota_exceeded"
  | "usage_unavailable"
  | "usage_invalid";

/** Dados mínimos para auditoria. Sem nome, e-mail, telefone ou conteúdo. */
export interface DecisionAudit {
  organizationId: string | null;
  module: string;
  kind: OperationKind | "invalid";
  metric: string | null;
  limit: number | null;
  used: number | null;
  delta: number | null;
  access: "operate" | "read_export" | null;
  sources: readonly string[];
}

export type EntitlementDecision =
  | { outcome: "allow"; reason: AllowReason; audit: DecisionAudit }
  | { outcome: "read_only"; reason: ReadOnlyReason; audit: DecisionAudit }
  | { outcome: "deny"; reason: DenyReason; audit: DecisionAudit };
