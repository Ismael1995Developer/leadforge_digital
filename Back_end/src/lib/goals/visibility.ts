/**
 * Quem VÊ cada métrica no Dashboard e no Meu Dia (GOALS.6) — PURO.
 *
 * Aprovado: contagem sem valor em R$ (vendas, leads, propostas) é de quem
 * trabalha no espaço; tudo o mais exige o Financeiro, inclusive horas, cujo
 * módulo (Financeiro › Horas) é guardado por `requireFinance("read")`. A
 * lista é POSITIVA: métrica nova nasce fechada até alguém abri-la aqui.
 */

import type { GoalMetric } from "@prisma/client";

export const OPEN_TO_SPACE_MEMBERS: readonly GoalMetric[] = [
  "SALES_COUNT",
  "NEW_LEADS",
  "PROPOSALS_SENT",
];

export function canViewGoalMetric(
  metric: GoalMetric,
  viewer: { canReadFinance: boolean },
): boolean {
  return viewer.canReadFinance || OPEN_TO_SPACE_MEMBERS.includes(metric);
}
