/**
 * Detecção de conflito com um planejamento já existente pro mesmo
 * cliente+período. Opera sobre dado já buscado (o repositório busca, esta
 * função só decide) — pura, testável sem banco.
 */

import type { EditorialPlanDTO, PlanConflictInfo } from "./types";

/**
 * `currentPlan` é o plano `ATUAL` já buscado pro cliente+ano+mês (ou `null`
 * se não existe nenhum). Devolve as informações do conflito pra alimentar o
 * diálogo de 5 opções, ou `null` quando não há conflito (pode gerar direto).
 */
export function detectPlanConflict(
  currentPlan: EditorialPlanDTO | null,
  year: number,
  month: number,
): PlanConflictInfo | null {
  if (!currentPlan) return null;
  if (currentPlan.year !== year || currentPlan.month !== month) return null;

  return {
    existingPlanId: currentPlan.id,
    existingVersion: currentPlan.version,
    itemCount: currentPlan.items.length,
    updatedAt: currentPlan.updatedAt,
  };
}
