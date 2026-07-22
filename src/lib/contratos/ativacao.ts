/**
 * LeadForge Contratos — Fase 10: ativação automática (§17-19). Funções
 * puras — client-safe.
 */

/** D+N a partir do início do contrato (UTC, sem deslocamento de fuso). */
export function computeDueDate(
  contractStartDate: Date,
  dayOffset: number,
): Date {
  const d = new Date(contractStartDate);
  d.setUTCDate(d.getUTCDate() + dayOffset);
  return d;
}

export interface TemplateWithDependency {
  id: string;
  dependsOnId: string | null;
}

/**
 * Traduz a dependência entre TEMPLATES (`ActivityTemplate.dependsOnId`,
 * aponta pra outro template do mesmo serviço) na dependência entre as
 * TASKS reais já geradas (`Task.dependsOnId`, aponta pra outra task) — só
 * é possível depois que todas as tasks da ativação já existem, por isso é
 * uma 2ª passada separada da criação. `templateIdToTaskId` mapeia o id do
 * template pro id da task que foi gerada a partir dele.
 */
export function mapTemplateDependenciesToTasks(
  templates: TemplateWithDependency[],
  templateIdToTaskId: Map<string, string>,
): { taskId: string; dependsOnTaskId: string }[] {
  const result: { taskId: string; dependsOnTaskId: string }[] = [];
  for (const t of templates) {
    if (!t.dependsOnId) continue;
    const taskId = templateIdToTaskId.get(t.id);
    const dependsOnTaskId = templateIdToTaskId.get(t.dependsOnId);
    if (taskId && dependsOnTaskId) {
      result.push({ taskId, dependsOnTaskId });
    }
  }
  return result;
}
