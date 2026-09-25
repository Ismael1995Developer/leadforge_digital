/**
 * Gate BACKLOG → PLANNING: dados mínimos da definição do projeto.
 * Autoridade no backend (completeProjectPlanStage), não só na UI.
 */

export const BACKLOG_DEFINITION_REQUIRED_MESSAGE =
  "Conclua a definição do projeto antes de avançar para o Planejamento: problema, objetivo, descrição, escopo, fora do escopo, complexidade e estratégia de execução.";

export interface BacklogDefinitionFields {
  problemStatement: string | null | undefined;
  objective: string | null | undefined;
  description: string | null | undefined;
  scopeIn: string | null | undefined;
  scopeOut: string | null | undefined;
  complexity: string | null | undefined;
  executionStrategy: string | null | undefined;
}

function filled(v: string | null | undefined): boolean {
  return Boolean(v && v.trim().length > 0);
}

/** Campos faltando para concluir BACKLOG (lista vazia = ok). */
export function backlogDefinitionGaps(
  p: BacklogDefinitionFields,
): (keyof BacklogDefinitionFields)[] {
  const gaps: (keyof BacklogDefinitionFields)[] = [];
  if (!filled(p.problemStatement)) gaps.push("problemStatement");
  if (!filled(p.objective)) gaps.push("objective");
  if (!filled(p.description)) gaps.push("description");
  if (!filled(p.scopeIn)) gaps.push("scopeIn");
  if (!filled(p.scopeOut)) gaps.push("scopeOut");
  if (!p.complexity) gaps.push("complexity");
  if (!filled(p.executionStrategy)) gaps.push("executionStrategy");
  return gaps;
}

export function assertBacklogDefinitionReady(p: BacklogDefinitionFields): void {
  if (backlogDefinitionGaps(p).length > 0) {
    throw new Error(BACKLOG_DEFINITION_REQUIRED_MESSAGE);
  }
}
