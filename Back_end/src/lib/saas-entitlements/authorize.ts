/**
 * Decisão de direito e cota para UMA operação — função pura.
 *
 * Aplica o direito que o resolvedor já calculou (`access`, `write`,
 * `killedByFlag`, `canRead`, `limits`). Não usa `canCreate` nem `overQuota`
 * do resolvedor: eles testam TODAS as métricas do módulo, e a matriz
 * INTERNAL_TEST repete métricas com teto 0 (`automations`, `aiCents`...) em
 * cada módulo, o que faria `canCreate` ser `false` até para criar um contato.
 * Aqui só a métrica DA OPERAÇÃO entra na conta.
 *
 * Política por tipo de operação (D2 e D34; a D34 é recomendação ainda não
 * confirmada pelo proprietário):
 *   read/export  módulo presente, salvo `emergency`
 *   create       `operate` + `write` + sem kill switch + cabe na métrica
 *   update       `operate` + `write`; ACIMA do teto pode editar
 *   delete       módulo presente (inclusive em `read_export`, para voltar ao
 *                teto); exclusão é lógica, nada é apagado
 *
 * Sem efeito colateral: não lê banco, não loga, não grava, não chama rede.
 * A decisão isolada NÃO reserva cota (ver `quota.ts`).
 */

import { moduleByKey } from "../saas-catalog/resolve";
import type { ResolvedModule } from "../saas-catalog/types";
import {
  checkQuota,
  isCount,
  isTrustedUsage,
  type QuotaVerdict,
} from "./quota";
import {
  DEFAULT_MAX_RIGHTS_AGE_MS,
  OPERATION_KINDS,
  type AuthorizeOptions,
  type DecisionAudit,
  type DenyReason,
  type EntitlementDecision,
  type EntitlementSubject,
  type OperationRequest,
} from "./types";

function emptyAudit(
  request: Partial<OperationRequest> | null,
  organizationId: string | null,
): DecisionAudit {
  const kind = OPERATION_KINDS.find((k) => k === request?.kind);
  return {
    organizationId,
    module: typeof request?.module === "string" ? request.module : "",
    kind: kind ?? "invalid",
    metric: typeof request?.metric === "string" ? request.metric : null,
    limit: null,
    used: null,
    delta: null,
    access: null,
    sources: [],
  };
}

function auditWith(
  base: DecisionAudit,
  module: ResolvedModule,
  extra: Partial<DecisionAudit> = {},
): DecisionAudit {
  return {
    ...base,
    access: module.access,
    sources: [...module.sources],
    ...extra,
  };
}

function deny(reason: DenyReason, audit: DecisionAudit): EntitlementDecision {
  return { outcome: "deny", reason, audit };
}

function validRequest(
  request: OperationRequest,
): request is OperationRequest & { kind: (typeof OPERATION_KINDS)[number] } {
  if (typeof request !== "object" || request === null) return false;
  if (typeof request.module !== "string" || request.module.trim() === "") {
    return false;
  }
  if (!OPERATION_KINDS.includes(request.kind)) return false;
  if (request.metric !== undefined) {
    if (typeof request.metric !== "string" || request.metric.trim() === "") {
      return false;
    }
    // Métrica só existe em operação que aumenta consumo.
    if (request.kind !== "create") return false;
  }
  if (request.delta !== undefined && request.metric === undefined) return false;
  return true;
}

function quotaReason(verdict: Exclude<QuotaVerdict, "ok">): DenyReason {
  switch (verdict) {
    case "cap_missing":
      return "quota_missing";
    case "cap_invalid":
      return "quota_invalid";
    case "not_included":
      return "metric_not_included";
    case "exceeded":
      return "quota_exceeded";
    case "usage_invalid":
      return "usage_invalid";
    case "delta_invalid":
      return "invalid_request";
  }
}

function decideCreate(
  module: ResolvedModule,
  request: OperationRequest,
  base: DecisionAudit,
): EntitlementDecision {
  if (module.access !== "operate") {
    return {
      outcome: "read_only",
      reason: "read_export_only",
      audit: auditWith(base, module),
    };
  }
  if (!module.write) {
    return {
      outcome: "read_only",
      reason: "module_read_only",
      audit: auditWith(base, module),
    };
  }
  if (module.killedByFlag) {
    return deny("technical_block", auditWith(base, module));
  }
  if (request.metric === undefined) {
    return {
      outcome: "allow",
      reason: "allowed",
      audit: auditWith(base, module),
    };
  }

  const delta = request.delta ?? 1;
  const cap = module.limits[request.metric];
  const audit = auditWith(base, module, {
    limit: isCount(cap) ? cap : null,
    delta: isCount(delta) ? delta : null,
  });
  if (request.usage === undefined) return deny("usage_unavailable", audit);
  if (
    !isTrustedUsage(request.usage) ||
    request.usage.metric !== request.metric
  ) {
    return deny("usage_invalid", audit);
  }
  const used = request.usage.value;
  const withUsed = { ...audit, used: isCount(used) ? used : null };
  const verdict = checkQuota({ cap, used, delta });
  if (verdict !== "ok") return deny(quotaReason(verdict), withUsed);
  return { outcome: "allow", reason: "allowed", audit: withUsed };
}

/**
 * Decide se `request` pode acontecer para `subject`. Nunca lança: entrada
 * malformada vira `deny`.
 */
export function authorizeOperation(
  subject: EntitlementSubject,
  request: OperationRequest,
  options: AuthorizeOptions,
): EntitlementDecision {
  if (subject.kind === "agency") {
    // Isenção: o direito SaaS nem é lido (a agência não depende dele).
    return {
      outcome: "allow",
      reason: "agency_exempt",
      audit: emptyAudit(request, null),
    };
  }

  const base = emptyAudit(request, subject.organizationId);
  if (!validRequest(request)) return deny("invalid_request", base);

  const rights = subject.rights;
  if (!rights) return deny("rights_unavailable", base);
  if (
    typeof subject.organizationId !== "string" ||
    subject.organizationId === "" ||
    rights.organizationId !== subject.organizationId
  ) {
    // Direito de outra organização nunca vale (IDOR).
    return deny("scope_mismatch", base);
  }

  const asOf = subject.rightsAsOf?.getTime();
  const now = options.now?.getTime();
  if (!Number.isFinite(asOf) || !Number.isFinite(now)) {
    return deny("rights_unavailable", base);
  }
  // Direito calculado para um instante futuro seria concessão antecipada.
  if (asOf > now) return deny("rights_not_effective", base);
  const maxAge = options.maxRightsAgeMs ?? DEFAULT_MAX_RIGHTS_AGE_MS;
  if (now - asOf > maxAge) return deny("rights_stale", base);

  const found = moduleByKey(rights, request.module);
  if (!found) return deny("no_module", base);

  // `emergency` corta tudo, inclusive leitura e exportação.
  if (!found.canRead) {
    return deny("technical_emergency", auditWith(base, found));
  }

  switch (request.kind) {
    case "read":
    case "export":
    case "delete":
      return {
        outcome: "allow",
        reason: "allowed",
        audit: auditWith(base, found),
      };
    case "update":
      if (found.access !== "operate") {
        return {
          outcome: "read_only",
          reason: "read_export_only",
          audit: auditWith(base, found),
        };
      }
      if (!found.write) {
        return {
          outcome: "read_only",
          reason: "module_read_only",
          audit: auditWith(base, found),
        };
      }
      return {
        outcome: "allow",
        reason: "allowed",
        audit: auditWith(base, found),
      };
    case "create":
      return decideCreate(found, request, base);
  }
}
