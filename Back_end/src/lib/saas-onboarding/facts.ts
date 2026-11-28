/**
 * Catálogo FECHADO de fatos que concluem um passo de onboarding (Feature-052.2).
 * O administrador escolhe um destes; não existe passo "marcado à mão", então o
 * navegador não consegue forjar progresso. Fato novo = código novo aqui.
 */

import type { LegisproFacts } from "@backend/lib/saas-legispro-bridge/facts";
import type { OnboardingFacts } from "./checklist";

export const FLOW_FACT_KEYS = [
  "flow.contact",
  "flow.deal",
  "flow.task",
  "flow.file",
  "flow.team",
] as const;

export const LEGISPRO_FACT_KEYS = [
  "lp.office",
  "lp.client",
  "lp.process",
  "lp.monitoring",
  "lp.profile",
  // Feature-063: SIJ ativo no fornecedor (confirmado pela equipe).
  "lp.sij",
] as const;

export type FlowFactKey = (typeof FLOW_FACT_KEYS)[number];

/** Produto → fatos que ele sabe verificar hoje. */
export const FACT_CATALOG: Record<string, readonly string[]> = {
  leadforge_flow: FLOW_FACT_KEYS,
  erp_juridico: LEGISPRO_FACT_KEYS,
};

export function isKnownFact(productKey: string, factKey: string): boolean {
  return FACT_CATALOG[productKey]?.includes(factKey) ?? false;
}

/** Regra pura: o fato é verdadeiro? Fato desconhecido nunca conclui o passo. */
export function isFactDone(factKey: string, f: OnboardingFacts): boolean {
  switch (factKey) {
    case "flow.contact":
      return f.contacts > 0;
    case "flow.deal":
      return f.deals > 0;
    case "flow.task":
      return f.tasks > 0;
    case "flow.file":
      return f.files > 0;
    case "flow.team":
      return f.members > 1;
    default:
      return false;
  }
}

/**
 * Regra pura sobre a foto de uso do LegisPro (Feature-052.4). Processo conta
 * cadastrado ou importado; monitoramento = OAB cadastrada (sem ela o robô de
 * publicações não busca nada); perfil = contato do escritório + OAB.
 */
export function isLegisproFactDone(factKey: string, f: LegisproFacts): boolean {
  switch (factKey) {
    case "lp.office":
      return f.officeContactFilled;
    case "lp.client":
      return f.clients > 0;
    case "lp.process":
      return f.processes > 0 || f.importsCompleted > 0;
    case "lp.monitoring":
      return f.oabConfigured;
    // Perfil ideal (decisão do dono, 2026-11-24): o escritório pronto para usar
    // tudo, o que exige contato preenchido E OAB cadastrada (sem a OAB o
    // monitoramento de publicações não funciona).
    case "lp.profile":
      return f.officeContactFilled && f.oabConfigured;
    // Feature-063: ao menos uma OAB com SIJ ativo. LegisPro sem o dado = não.
    case "lp.sij":
      return (f.sijOabsActive ?? 0) > 0;
    default:
      return false;
  }
}
