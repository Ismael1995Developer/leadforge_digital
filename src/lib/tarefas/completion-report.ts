/**
 * Validação do parecer de execução (Task vinculada a Ticket).
 * Texto simples — sem HTML. Autoridade no backend em updateTask/moveTask.
 */

export const COMPLETION_REPORT_MAX = 4000;

export const COMPLETION_REPORT_REQUIRED_MESSAGE =
  "Informe o parecer da execução para concluir a tarefa vinculada ao chamado.";

export const COMPLETION_REPORT_KANBAN_MESSAGE =
  "Tarefa vinculada a chamado: conclua pelo formulário informando o parecer da execução (não pelo quadro Kanban).";

/** Normaliza e valida tamanho. `null` = ausente/vazio após trim. */
export function normalizeCompletionReport(
  raw: string | null | undefined,
): string | null {
  if (raw == null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > COMPLETION_REPORT_MAX) {
    return trimmed.slice(0, COMPLETION_REPORT_MAX);
  }
  return trimmed;
}
