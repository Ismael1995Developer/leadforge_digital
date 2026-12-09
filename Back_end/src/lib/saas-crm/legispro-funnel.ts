/**
 * Projeção comercial do LegisPro (Feature-067.1).
 *
 * Não cria pipeline, não grava negócio e não envia mensagem. O cartão continua
 * no CRM "SaaS Gestão" (`deriveSaasCrmStage`) e o aviso continua na recuperação
 * já existente (`detectReasons`). Esta função só nomeia o momento e decide o
 * que pode seguir adiante.
 *
 * O navegador nunca libera assinatura: com `source: "frontend"` o estágio pago
 * e a recuperação saem vazios.
 */

import {
  effectiveTrialDays,
  type TrialPolicy,
} from "../saas-catalog/trial-policy";
import {
  detectReasons,
  type RecoveryFacts,
  type RecoveryReason,
} from "../saas-recovery/detect";
import {
  deriveSaasCrmStage,
  type OrganizationCrmFacts,
  type SaasCrmStageSlug,
} from "./stage";

export type FunnelMoment =
  | "cadastro_iniciado"
  | "abandono"
  | "trial_ativo"
  | "trial_sem_uso"
  | "usuario_ativo"
  | "checkout"
  | "pagamento"
  | "assinatura"
  | "recuperacao";

const DAY_MS = 24 * 60 * 60 * 1000;
const COMMERCIAL_KEYS = [
  "utmSource",
  "utmMedium",
  "utmCampaign",
  "utmContent",
  "utmTerm",
  "planInterest",
  "trialStatus",
  "lastAccessAt",
] as const;

/** Chave ou valor que carregaria peça, parte ou documento jurídico. */
const SENSITIVE = /processo|cnj|cliente|parte|oab|cpf|cnpj|documento/i;

export interface LegisproFunnelFacts {
  now: Date;
  source: "server" | "frontend";
  provisioned: boolean;
  exempt: boolean;
  subscriptions: OrganizationCrmFacts["subscriptions"];
  assignments: OrganizationCrmFacts["assignments"];
  trialEndsAt: Date | null;
  /** Uso não sensível: entrou no produto durante o teste. Não é nome de cliente. */
  trialUsed: boolean;
  everPaid: boolean;
  paymentOverdueSince: Date | null;
  cancelRequestedAt: Date | null;
  loginKnown: boolean;
  lastLoginAt: Date | null;
  boundSince: Date;
  onboardingAbandoned: boolean;
  inUse: boolean;
  unsubscribed: boolean;
  attribution: Readonly<Record<string, unknown>>;
}

export interface FunnelProjection {
  moment: FunnelMoment;
  /** `null` quando o fato veio do navegador: não há cartão a mover. */
  stage: SaasCrmStageSlug | null;
  recovery: RecoveryReason[];
  /** E-mail ao cliente continua retido até autorização explícita (pendência B3). */
  email: "held";
  /** Motivo para encerrar avisos que já não cabem. */
  cancelAutomations: "descadastro" | "assinatura" | "regularizado" | null;
  attribution: Record<string, string | number>;
}

/** Dias e fim do teste a partir da política e da versão. Não fixa 7. */
export function trialWindow(
  policy: TrialPolicy,
  versionDays: number,
  startedAt: Date,
): { days: number; endsAt: Date | null } {
  const days = effectiveTrialDays(policy, versionDays);
  if (days <= 0) return { days: 0, endsAt: null };
  return { days, endsAt: new Date(startedAt.getTime() + days * DAY_MS) };
}

export function commercialAttribution(
  input: Readonly<Record<string, unknown>>,
): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const key of COMMERCIAL_KEYS) {
    if (SENSITIVE.test(key)) continue;
    const value = input[key];
    if (typeof value === "string") {
      const text = value.trim().slice(0, 120);
      if (text && !SENSITIVE.test(text)) out[key] = text;
    } else if (typeof value === "number" && Number.isFinite(value)) {
      out[key] = value;
    }
  }
  const usage = input.usage;
  if (usage && typeof usage === "object" && !Array.isArray(usage)) {
    for (const [key, value] of Object.entries(usage)) {
      if (SENSITIVE.test(key)) continue;
      if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
        out[`usage.${key}`] = value;
      }
    }
  }
  return out;
}

function serverOrganization(facts: LegisproFunnelFacts): OrganizationCrmFacts {
  if (facts.source === "frontend") {
    return { provisioned: false, subscriptions: [], assignments: [] };
  }
  return {
    provisioned: facts.provisioned,
    subscriptions: facts.subscriptions,
    assignments: facts.assignments,
  };
}

function hasLivePaid(facts: LegisproFunnelFacts): boolean {
  if (facts.source === "frontend") return false;
  return facts.subscriptions.some((item) =>
    [
      "active",
      "past_due",
      "cancel_at_period_end",
      "read_only",
      "suspended",
    ].includes(item.status),
  );
}

function recoveryOf(facts: LegisproFunnelFacts): RecoveryReason[] {
  if (facts.source === "frontend" || facts.unsubscribed) return [];
  const live = hasLivePaid(facts);
  const recoveryFacts: RecoveryFacts = {
    now: facts.now,
    productKey: "erp_juridico",
    exempt: facts.exempt,
    hasLivePaid: live,
    everPaid: facts.source === "server" && facts.everPaid,
    trialEndsAt: facts.trialEndsAt,
    paymentOverdueSince: facts.paymentOverdueSince,
    cancelRequestedAt: facts.cancelRequestedAt,
    loginKnown: facts.loginKnown,
    lastLoginAt: facts.lastLoginAt,
    boundSince: facts.boundSince,
    onboardingAbandoned: facts.onboardingAbandoned,
    inUse: facts.inUse,
  };
  return detectReasons(recoveryFacts).map((item) => item.reason);
}

function momentOf(
  facts: LegisproFunnelFacts,
  stage: SaasCrmStageSlug | null,
): FunnelMoment {
  if (facts.source === "frontend") return "cadastro_iniciado";
  const statuses = facts.subscriptions.map((item) => item.status);
  if (!facts.provisioned && statuses.includes("abandoned")) return "abandono";
  if (!facts.provisioned && statuses.includes("pending_payment"))
    return "checkout";
  if (statuses.includes("pending_payment") && stage === "saas_free_ativo") {
    return "pagamento";
  }
  if (stage === "saas_plus" || stage === "saas_premium") return "assinatura";
  if (stage === "saas_em_risco" || stage === "saas_cancelada")
    return "recuperacao";
  if (stage === "saas_cadastro") return "cadastro_iniciado";
  if (facts.trialEndsAt && facts.trialEndsAt > facts.now) {
    return facts.trialUsed ? "trial_ativo" : "trial_sem_uso";
  }
  if (facts.trialEndsAt && facts.trialEndsAt <= facts.now) return "recuperacao";
  return "usuario_ativo";
}

export function projectLegisproFunnel(
  facts: LegisproFunnelFacts,
): FunnelProjection {
  const organization = serverOrganization(facts);
  const stage =
    facts.source === "frontend" ? null : deriveSaasCrmStage(organization);
  const moment = momentOf(facts, stage);
  const recovery = recoveryOf(facts);
  const cancelAutomations = facts.unsubscribed
    ? "descadastro"
    : moment === "assinatura"
      ? "assinatura"
      : recovery.length === 0 && facts.everPaid
        ? "regularizado"
        : null;
  return {
    moment,
    stage,
    recovery,
    email: "held",
    cancelAutomations,
    attribution: commercialAttribution(facts.attribution),
  };
}
