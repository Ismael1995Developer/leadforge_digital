/**
 * Busca textual do quadro de Tarefas — client-side (o board inteiro já é
 * carregado no navegador para permitir o drag-and-drop entre colunas, então
 * filtrar em memória evita round-trips a cada tecla e dá busca instantânea).
 *
 * Ignora maiúsculas/minúsculas e acentos (normaliza para NFD e remove os
 * diacríticos — mesma técnica de utils/utils.ts:slugify), e varre título,
 * descrição, responsável, etiquetas e o conteúdo dos itens do checklist.
 */

import type { TaskDTO } from "./types";

/** "Álvaro Não-Sei" → "alvaro nao-sei". */
export function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

/** true quando `query` aparece em título, descrição, responsável (direto ou
 *  por função), etiquetas ou em algum item do checklist da tarefa. */
export function taskMatchesQuery(task: TaskDTO, query: string): boolean {
  const q = normalizeText(query.trim());
  if (!q) return true;

  const haystacks: (string | null | undefined)[] = [
    task.title,
    task.description,
    task.assigneeName,
    task.teamRoleName,
    task.teamRoleCurrentUserName,
    task.clientName,
    ...task.tags,
    ...task.checklist.map((item) => item.text),
  ];

  return haystacks.some(
    (h) => typeof h === "string" && normalizeText(h).includes(q),
  );
}
