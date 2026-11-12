/**
 * Risco de cancelamento do cliente SaaS (Feature-021.4). Regra PURA: fatos
 * entram, pontuação e motivos saem. Pesos e cortes ficam nesta constante para
 * serem lidos e ajustados em um só lugar.
 */

export type StandingKey =
  | "none"
  | "active"
  | "past_due"
  | "read_only"
  | "suspended";

export interface RiskFacts {
  /** Dias desde o último acesso de qualquer membro; `null` = nunca entrou. */
  daysSinceLogin: number | null;
  /** Itens criados nos últimos 30 dias (negócios, tarefas, contatos). */
  activity30d: number;
  standing: StandingKey;
  /** Última nota da pesquisa de satisfação; `null` = sem resposta. */
  lastNps: number | null;
  /** Dias desde a criação da organização. */
  ageDays: number;
}

export type RiskLevel = "low" | "medium" | "high";

export interface RiskResult {
  score: number;
  level: RiskLevel;
  reasons: string[];
}

export const RISK_WEIGHTS = {
  /** Organização mais nova que isto ainda não tem dados para julgar. */
  minAgeDays: 7,
  high: 60,
  medium: 30,
} as const;

export function scoreRisk(f: RiskFacts): RiskResult {
  if (f.ageDays < RISK_WEIGHTS.minAgeDays) {
    return { score: 0, level: "low", reasons: [] };
  }
  let score = 0;
  const reasons: string[] = [];
  const add = (points: number, reason: string) => {
    score += points;
    reasons.push(reason);
  };

  if (f.daysSinceLogin === null) add(35, "Ninguém acessou ainda");
  else if (f.daysSinceLogin >= 30) add(35, "Sem acesso há 30 dias ou mais");
  else if (f.daysSinceLogin >= 14) add(20, "Sem acesso há 14 dias ou mais");
  else if (f.daysSinceLogin >= 7) add(8, "Sem acesso há 7 dias ou mais");

  if (f.activity30d === 0) add(25, "Nenhum uso nos últimos 30 dias");
  else if (f.activity30d < 3) add(10, "Pouco uso nos últimos 30 dias");

  if (f.standing === "past_due") add(25, "Pagamento em atraso");
  else if (f.standing === "read_only" || f.standing === "suspended") {
    add(40, "Acesso restrito por falta de pagamento");
  }

  if (f.lastNps !== null) {
    if (f.lastNps <= 6) add(20, "Nota baixa na pesquisa de satisfação");
    else if (f.lastNps <= 8) add(5, "Nota neutra na pesquisa de satisfação");
  }

  score = Math.min(100, score);
  const level: RiskLevel =
    score >= RISK_WEIGHTS.high
      ? "high"
      : score >= RISK_WEIGHTS.medium
        ? "medium"
        : "low";
  return { score, level, reasons };
}
