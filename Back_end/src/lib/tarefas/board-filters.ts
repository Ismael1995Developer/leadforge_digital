/**
 * Filtros e ordenação do quadro de Tarefas — funções puras (sem I/O), usadas
 * pelo TarefasBoard sobre o board já carregado (client-side, ver search.ts
 * para a justificativa). Mantidas separadas para serem testáveis isoladamente.
 */

import {
  EMPTY_BOARD_FILTERS,
  PRIORITY_RANK,
  TASK_SORT_KEYS,
  type Priority,
  type TaskBoardFilters,
  type TaskDTO,
  type TaskSortKey,
  type TaskStatus,
  type TaskType,
} from "./types";
import { startOfDay } from "@backend/lib/shared/dates";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Data do prazo à meia-noite local (dueDate vem em ISO UTC "data pura"). */
function dueDateOnly(task: TaskDTO): Date | null {
  if (!task.dueDate) return null;
  // dueDate é persistido como "data pura" (sem hora) em UTC — ler em UTC evita
  // o prazo "andar" um dia por causa do fuso do navegador.
  const iso = task.dueDate.slice(0, 10);
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function isTaskOverdue(task: TaskDTO, today = new Date()): boolean {
  const due = dueDateOnly(task);
  if (!due) return false;
  return due.getTime() < startOfDay(today).getTime();
}

export function isDueToday(task: TaskDTO, today = new Date()): boolean {
  const due = dueDateOnly(task);
  if (!due) return false;
  return due.getTime() === startOfDay(today).getTime();
}

export function isDueThisWeek(task: TaskDTO, today = new Date()): boolean {
  const due = dueDateOnly(task);
  if (!due) return false;
  const start = startOfDay(today);
  const end = new Date(start.getTime() + 7 * DAY_MS);
  return due.getTime() >= start.getTime() && due.getTime() < end.getTime();
}

export function checklistProgress(task: TaskDTO): {
  done: number;
  total: number;
  complete: boolean;
} {
  const total = task.checklist.length;
  const done = task.checklist.filter((i) => i.done).length;
  return { done, total, complete: total > 0 && done === total };
}

/**
 * Efetiva "quando foi concluída": `completedAt`, com fallback pra
 * `updatedAt` em tarefas concluídas antes deste campo existir (ver schema) —
 * só chamar para tarefas que já estão numa coluna "concluído" do espaço.
 */
export function effectiveCompletedAt(task: TaskDTO): Date {
  return new Date(task.completedAt ?? task.updatedAt);
}

/** true quando a tarefa foi concluída há mais de `days` dias. */
export function isCompletedOlderThan(
  task: TaskDTO,
  days: number,
  now = new Date(),
): boolean {
  const completedAt = effectiveCompletedAt(task);
  return now.getTime() - completedAt.getTime() > days * DAY_MS;
}

export function applyTaskFilters(
  tasks: TaskDTO[],
  filters: TaskBoardFilters,
): TaskDTO[] {
  const now = new Date();
  return tasks.filter((t) => {
    if (filters.status.length && !filters.status.includes(t.status))
      return false;
    if (filters.priority.length && !filters.priority.includes(t.priority))
      return false;
    if (
      filters.assigneeId.length &&
      !(t.assigneeId && filters.assigneeId.includes(t.assigneeId))
    )
      return false;
    if (filters.type.length && !filters.type.includes(t.type)) return false;
    if (
      filters.tags.length &&
      !filters.tags.some((tag) => t.tags.includes(tag))
    )
      return false;

    if (filters.createdFrom && t.createdAt.slice(0, 10) < filters.createdFrom)
      return false;
    if (filters.createdTo && t.createdAt.slice(0, 10) > filters.createdTo)
      return false;

    if (filters.dueFrom || filters.dueTo) {
      const due = t.dueDate?.slice(0, 10);
      if (!due) return false;
      if (filters.dueFrom && due < filters.dueFrom) return false;
      if (filters.dueTo && due > filters.dueTo) return false;
    }

    if (filters.overdue && !isTaskOverdue(t, now)) return false;
    if (filters.dueToday && !isDueToday(t, now)) return false;
    if (filters.dueThisWeek && !isDueThisWeek(t, now)) return false;
    if (filters.noDueDate && t.dueDate) return false;
    if (filters.hasProject && !t.projectPlanId) return false;

    const progress = checklistProgress(t);
    if (filters.hasChecklist && progress.total === 0) return false;
    if (filters.checklistPending && (progress.total === 0 || progress.complete))
      return false;
    if (filters.checklistDone && !progress.complete) return false;

    return true;
  });
}

/** Quantas dimensões de filtro estão ativas (para o badge do botão "Filtros"). */
export function countActiveFilters(filters: TaskBoardFilters): number {
  let count = 0;
  if (filters.status.length) count++;
  if (filters.priority.length) count++;
  if (filters.assigneeId.length) count++;
  if (filters.type.length) count++;
  if (filters.tags.length) count++;
  if (filters.createdFrom || filters.createdTo) count++;
  if (filters.dueFrom || filters.dueTo) count++;
  if (filters.overdue) count++;
  if (filters.dueToday) count++;
  if (filters.dueThisWeek) count++;
  if (filters.noDueDate) count++;
  if (filters.hasProject) count++;
  if (filters.hasChecklist) count++;
  if (filters.checklistPending) count++;
  if (filters.checklistDone) count++;
  return count;
}

function dueSortValue(task: TaskDTO): number {
  // Sem prazo vai para o fim, tanto em "mais próximo" quanto "mais distante"
  // (ambos usam Infinity — a direção é invertida no comparator).
  return task.dueDate ? new Date(task.dueDate).getTime() : Infinity;
}

/**
 * Ordena as tarefas de UMA coluna pela chave escolhida. "manual" é a
 * identidade (mantém a ordem por `position` vinda do backend) — é a única
 * ordenação cujo resultado pode ser persistido pelo drag-and-drop.
 */
export function sortTasks(tasks: TaskDTO[], sort: TaskSortKey): TaskDTO[] {
  if (sort === "manual") return tasks;
  const copy = [...tasks];
  switch (sort) {
    case "priority":
      return copy.sort(
        (a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority],
      );
    case "dueSoon":
      return copy.sort((a, b) => dueSortValue(a) - dueSortValue(b));
    case "dueFar":
      return copy.sort((a, b) => {
        // Sem prazo continua por último mesmo ordenando do mais distante
        // pro mais próximo — não faria sentido abrir com "sem prazo".
        const av = dueSortValue(a);
        const bv = dueSortValue(b);
        if (av === Infinity && bv === Infinity) return 0;
        if (av === Infinity) return 1;
        if (bv === Infinity) return -1;
        return bv - av;
      });
    case "newest":
      return copy.sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      );
    case "oldest":
      return copy.sort(
        (a, b) =>
          new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
      );
    case "updatedRecent":
      return copy.sort(
        (a, b) =>
          new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
      );
    case "az":
      return copy.sort((a, b) => a.title.localeCompare(b.title, "pt-BR"));
    case "za":
      return copy.sort((a, b) => b.title.localeCompare(a.title, "pt-BR"));
    case "assignee":
      return copy.sort((a, b) =>
        (a.assigneeName ?? "\uffff").localeCompare(
          b.assigneeName ?? "\uffff",
          "pt-BR",
        ),
      );
    default:
      return copy;
  }
}

// ---------------------------------------------------------------------------
// Persistência em URL — busca, filtros e ordenação sobrevivem a navegação/
// reload (query params). Funções puras (recebem/devolvem URLSearchParams já
// clonados) para serem testáveis sem depender do router do Next.
// ---------------------------------------------------------------------------

const BOOL_FILTER_KEYS = [
  "overdue",
  "dueToday",
  "dueThisWeek",
  "noDueDate",
  "hasProject",
  "hasChecklist",
  "checklistPending",
  "checklistDone",
] as const satisfies readonly (keyof TaskBoardFilters)[];

export function encodeBoardStateToParams(
  params: URLSearchParams,
  state: { q: string; sort: TaskSortKey; filters: TaskBoardFilters },
): URLSearchParams {
  const next = new URLSearchParams(params);
  const set = (key: string, value: string | undefined) => {
    if (value) next.set(key, value);
    else next.delete(key);
  };

  set("q", state.q.trim() || undefined);
  set("sort", state.sort !== "manual" ? state.sort : undefined);
  set("status", state.filters.status.join(",") || undefined);
  set("priority", state.filters.priority.join(",") || undefined);
  set("assignee", state.filters.assigneeId.join(",") || undefined);
  set("type", state.filters.type.join(",") || undefined);
  set("tags", state.filters.tags.join(",") || undefined);
  set("createdFrom", state.filters.createdFrom);
  set("createdTo", state.filters.createdTo);
  set("dueFrom", state.filters.dueFrom);
  set("dueTo", state.filters.dueTo);
  for (const key of BOOL_FILTER_KEYS) {
    set(key, state.filters[key] ? "1" : undefined);
  }
  return next;
}

export function decodeBoardStateFromParams(params: URLSearchParams): {
  q: string;
  sort: TaskSortKey;
  filters: TaskBoardFilters;
} {
  const csv = (key: string) =>
    (params.get(key) ?? "").split(",").filter(Boolean);
  const sortParam = params.get("sort");
  const sort = (TASK_SORT_KEYS as readonly string[]).includes(sortParam ?? "")
    ? (sortParam as TaskSortKey)
    : "manual";

  const filters: TaskBoardFilters = {
    ...EMPTY_BOARD_FILTERS,
    status: csv("status") as TaskStatus[],
    priority: csv("priority") as Priority[],
    assigneeId: csv("assignee"),
    type: csv("type") as TaskType[],
    tags: csv("tags"),
    createdFrom: params.get("createdFrom") ?? undefined,
    createdTo: params.get("createdTo") ?? undefined,
    dueFrom: params.get("dueFrom") ?? undefined,
    dueTo: params.get("dueTo") ?? undefined,
  };
  for (const key of BOOL_FILTER_KEYS) {
    filters[key] = params.get(key) === "1";
  }

  return { q: params.get("q") ?? "", sort, filters };
}
