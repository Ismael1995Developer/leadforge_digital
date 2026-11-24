/**
 * Quando uma pesquisa aparece para uma pessoa (Feature-054). Regra pura: o
 * servidor entrega os fatos (idade da conta, última resposta, períodos já
 * respondidos, onboarding concluído) e esta função decide, sem banco.
 *
 * - Frequência: no máximo uma pesquisa a cada `GLOBAL_MIN_DAYS` por pessoa,
 *   além do intervalo da própria pesquisa (vale o MAIOR dos dois).
 * - Cada gatilho tem a chave do seu período (`periodKey`): "2026-Q4" no
 *   trimestral, "onboarding" no pós-onboarding. Uma resposta por pessoa e
 *   período; o servidor grava a chave em `SaasNpsResponse.quarter`.
 * - Nunca há recompensa nem texto que sugira nota.
 */

import { NPS_MIN_ACCOUNT_DAYS, quarterOf } from "./quarter";

export const SURVEY_TRIGGERS = [
  "QUARTERLY",
  "AFTER_ONBOARDING",
  "AFTER_SUPPORT",
] as const;
export type SurveyTrigger = (typeof SURVEY_TRIGGERS)[number];

export const SURVEY_KINDS = ["NPS", "CSAT"] as const;
export type SurveyKind = (typeof SURVEY_KINDS)[number];

/** Intervalo mínimo entre QUAISQUER duas pesquisas para a mesma pessoa. */
export const GLOBAL_MIN_DAYS = 30;

const DAY = 86_400_000;

export interface SurveyForEligibility {
  id: string;
  trigger: SurveyTrigger;
  minDaysBetween: number;
}

export interface PersonFacts {
  /** Dias desde que a pessoa/organização começou a usar o produto. */
  accountAgeDays: number;
  /** Quando respondeu qualquer pesquisa pela última vez, ou `null`. */
  lastAnsweredAt: Date | null;
  /** Períodos já respondidos (`quarter`) por esta pessoa. */
  answeredPeriods: ReadonlySet<string>;
  onboardingComplete: boolean;
  /**
   * Pedido de suporte da pessoa cujo chamado foi FECHADO há pouco (Feature-058.8),
   * ou `null`. A chave do período é o id do pedido: um chamado, uma pesquisa.
   */
  closedSupport?: { requestId: string; closedAt: Date } | null;
}

/** Depois de quantos dias o fechamento do chamado deixa de pedir pesquisa. */
export const SUPPORT_SURVEY_WINDOW_DAYS = 14;

export interface DueSurvey {
  surveyId: string;
  periodKey: string;
}

/** Chave do período do gatilho, ou `null` se o gatilho não se aplica agora. */
export function periodKeyFor(
  trigger: SurveyTrigger,
  now: Date,
  facts: Pick<PersonFacts, "onboardingComplete" | "closedSupport">,
): string | null {
  if (trigger === "QUARTERLY") return quarterOf(now);
  if (trigger === "AFTER_ONBOARDING") {
    return facts.onboardingComplete ? "onboarding" : null;
  }
  // AFTER_SUPPORT: só enquanto o fechamento do chamado é recente.
  const support = facts.closedSupport;
  if (!support) return null;
  const age = now.getTime() - support.closedAt.getTime();
  if (age < 0 || age > SUPPORT_SURVEY_WINDOW_DAYS * DAY) return null;
  return `support:${support.requestId}`;
}

/** Ordem de prioridade quando mais de uma pesquisa estaria devida. */
const PRIORITY: Record<SurveyTrigger, number> = {
  AFTER_SUPPORT: 0,
  AFTER_ONBOARDING: 1,
  QUARTERLY: 2,
};

export function pickDueSurvey(
  surveys: readonly SurveyForEligibility[],
  facts: PersonFacts,
  now: Date = new Date(),
): DueSurvey | null {
  if (facts.accountAgeDays < NPS_MIN_ACCOUNT_DAYS) return null;
  const ordered = [...surveys].sort(
    (a, b) => PRIORITY[a.trigger] - PRIORITY[b.trigger],
  );
  for (const survey of ordered) {
    const periodKey = periodKeyFor(survey.trigger, now, facts);
    if (!periodKey || facts.answeredPeriods.has(periodKey)) continue;
    if (facts.lastAnsweredAt) {
      const gap = Math.max(GLOBAL_MIN_DAYS, survey.minDaysBetween);
      if (now.getTime() - facts.lastAnsweredAt.getTime() < gap * DAY) continue;
    }
    return { surveyId: survey.id, periodKey };
  }
  return null;
}

/** Nota válida para o tipo: NPS 0 a 10; CSAT 1 a 5. */
export function isValidScore(kind: SurveyKind, score: number): boolean {
  if (!Number.isInteger(score)) return false;
  return kind === "NPS" ? score >= 0 && score <= 10 : score >= 1 && score <= 5;
}
