/**
 * Modo sombra: calcula a decisão e a ENTREGA a quem observa, sem aplicá-la.
 *
 * - O resultado traz `enforced: false`. Quem chama NÃO pode usar `decision`
 *   para negar nada enquanto a D36 não for cumprida (bloqueio só depois de a
 *   sombra rodar sem falso positivo num tenant de teste).
 * - Nada é emitido por padrão: sem `sink` não há log, métrica nem gravação.
 *   `ShadowSink` é a costura para a observabilidade futura (a 017.3 injeta
 *   um que grava na trilha). Este módulo não instala telemetria.
 * - O registro é uma lista fixa de campos, sem nome, e-mail, telefone,
 *   mensagem ou conteúdo de cliente. Texto fora do padrão de chave vira
 *   `[invalid]`, para um valor livre não vazar por engano.
 * - Falha do `sink` ou da decisão nunca derruba a ação principal.
 */

import { authorizeOperation } from "./authorize";
import type {
  AuthorizeOptions,
  DecisionAudit,
  EntitlementDecision,
  EntitlementSubject,
  OperationRequest,
} from "./types";

export interface ShadowRecord {
  organizationId: string | null;
  module: string;
  kind: DecisionAudit["kind"];
  metric: string | null;
  outcome: EntitlementDecision["outcome"];
  reason: string;
  limit: number | null;
  used: number | null;
  delta: number | null;
  access: DecisionAudit["access"];
}

export type ShadowSink = (record: ShadowRecord) => void | Promise<void>;

export interface ShadowResult {
  /** Sempre `false`: a decisão não foi aplicada. */
  readonly enforced: false;
  /** `null` se o cálculo falhou (nunca lança para o chamador). */
  decision: EntitlementDecision | null;
  /** A decisão teria bloqueado a operação se estivesse em vigor. */
  wouldBlock: boolean;
  failed: boolean;
}

const SAFE_TOKEN = /^[A-Za-z0-9._:-]{1,80}$/;

function safe(value: string): string {
  return SAFE_TOKEN.test(value) ? value : "[invalid]";
}

function safeOrNull(value: string | null): string | null {
  return value === null ? null : safe(value);
}

/** Registro auditável, só com campos permitidos. */
export function toShadowRecord(decision: EntitlementDecision): ShadowRecord {
  const a = decision.audit;
  return {
    organizationId: safeOrNull(a.organizationId),
    module: safe(a.module),
    kind: a.kind,
    metric: safeOrNull(a.metric),
    outcome: decision.outcome,
    reason: decision.reason,
    limit: a.limit,
    used: a.used,
    delta: a.delta,
    access: a.access,
  };
}

export function runShadow(
  subject: EntitlementSubject,
  request: OperationRequest,
  options: AuthorizeOptions,
  sink?: ShadowSink,
): ShadowResult {
  let decision: EntitlementDecision;
  try {
    decision = authorizeOperation(subject, request, options);
  } catch {
    return { enforced: false, decision: null, wouldBlock: false, failed: true };
  }
  if (sink) {
    try {
      const pending = sink(toShadowRecord(decision));
      if (pending) void Promise.resolve(pending).catch(() => undefined);
    } catch {
      // A observação nunca derruba a operação.
    }
  }
  return {
    enforced: false,
    decision,
    wouldBlock: decision.outcome !== "allow",
    failed: false,
  };
}
