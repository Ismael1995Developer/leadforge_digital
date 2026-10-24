"use client";

import { useEffect, useState } from "react";
import { Search, SlidersHorizontal, X, ClipboardList } from "lucide-react";
import { FiltersPanel } from "./FiltersPanel";
import { countActiveFilters } from "@backend/lib/tarefas/board-filters";
import {
  EMPTY_BOARD_FILTERS,
  PRIORITY_LABELS,
  TASK_SORT_KEYS,
  TASK_SORT_LABELS,
  type TaskBoardFilters,
  type TaskSortKey,
} from "@backend/lib/tarefas/types";
import type { KanbanColumn, SpaceAccent } from "@backend/lib/spaces/config";

interface TeamMember {
  id: string;
  name: string;
}

interface Chip {
  key: string;
  label: string;
  remove: () => void;
}

function buildChips(
  filters: TaskBoardFilters,
  onChange: (f: TaskBoardFilters) => void,
  statusLabels: Record<string, string>,
  teamById: Map<string, string>,
): Chip[] {
  const chips: Chip[] = [];

  for (const s of filters.status) {
    chips.push({
      key: `status:${s}`,
      label: statusLabels[s] ?? s,
      remove: () =>
        onChange({ ...filters, status: filters.status.filter((v) => v !== s) }),
    });
  }
  for (const p of filters.priority) {
    chips.push({
      key: `priority:${p}`,
      label: PRIORITY_LABELS[p],
      remove: () =>
        onChange({
          ...filters,
          priority: filters.priority.filter((v) => v !== p),
        }),
    });
  }
  for (const a of filters.assigneeId) {
    chips.push({
      key: `assignee:${a}`,
      label: teamById.get(a) ?? "Responsável",
      remove: () =>
        onChange({
          ...filters,
          assigneeId: filters.assigneeId.filter((v) => v !== a),
        }),
    });
  }
  for (const t of filters.tags) {
    chips.push({
      key: `tag:${t}`,
      label: `#${t}`,
      remove: () =>
        onChange({ ...filters, tags: filters.tags.filter((v) => v !== t) }),
    });
  }
  if (filters.createdFrom || filters.createdTo) {
    chips.push({
      key: "created",
      label: `Criada ${filters.createdFrom ?? "…"} – ${filters.createdTo ?? "…"}`,
      remove: () =>
        onChange({ ...filters, createdFrom: undefined, createdTo: undefined }),
    });
  }
  if (filters.dueFrom || filters.dueTo) {
    chips.push({
      key: "due",
      label: `Prazo ${filters.dueFrom ?? "…"} – ${filters.dueTo ?? "…"}`,
      remove: () =>
        onChange({ ...filters, dueFrom: undefined, dueTo: undefined }),
    });
  }
  if (filters.overdue)
    chips.push({
      key: "overdue",
      label: "Atrasadas",
      remove: () => onChange({ ...filters, overdue: false }),
    });
  if (filters.dueToday)
    chips.push({
      key: "dueToday",
      label: "Vencem hoje",
      remove: () => onChange({ ...filters, dueToday: false }),
    });
  if (filters.dueThisWeek)
    chips.push({
      key: "dueThisWeek",
      label: "Vencem esta semana",
      remove: () => onChange({ ...filters, dueThisWeek: false }),
    });
  if (filters.noDueDate)
    chips.push({
      key: "noDueDate",
      label: "Sem prazo",
      remove: () => onChange({ ...filters, noDueDate: false }),
    });
  if (filters.hasProject)
    chips.push({
      key: "hasProject",
      label: "Com projeto",
      remove: () => onChange({ ...filters, hasProject: false }),
    });
  if (filters.hasChecklist)
    chips.push({
      key: "hasChecklist",
      label: "Com checklist",
      remove: () => onChange({ ...filters, hasChecklist: false }),
    });
  if (filters.checklistPending)
    chips.push({
      key: "checklistPending",
      label: "Checklist pendente",
      remove: () => onChange({ ...filters, checklistPending: false }),
    });
  if (filters.checklistDone)
    chips.push({
      key: "checklistDone",
      label: "Checklist concluído",
      remove: () => onChange({ ...filters, checklistDone: false }),
    });

  return chips;
}

export function TarefasToolbar({
  query,
  onQueryChange,
  filters,
  onFiltersChange,
  statusOptions,
  team,
  allTags,
  sort,
  onSortChange,
  accent,
  onManageTemplates,
}: {
  query: string;
  onQueryChange: (q: string) => void;
  filters: TaskBoardFilters;
  onFiltersChange: (f: TaskBoardFilters) => void;
  statusOptions: KanbanColumn[];
  team: TeamMember[];
  allTags: string[];
  sort: TaskSortKey;
  onSortChange: (s: TaskSortKey) => void;
  accent: SpaceAccent;
  onManageTemplates: () => void;
}) {
  const [inputValue, setInputValue] = useState(query);
  const [showFilters, setShowFilters] = useState(false);

  // Sincroniza se o pai mudar a busca por fora (ex.: limpar via URL).
  useEffect(() => setInputValue(query), [query]);

  // Debounce: só propaga (e refiltra) 300ms após parar de digitar.
  useEffect(() => {
    const t = setTimeout(() => {
      if (inputValue !== query) onQueryChange(inputValue);
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inputValue]);

  const statusLabels = Object.fromEntries(
    statusOptions.map((c) => [c.status, c.label]),
  );
  const teamById = new Map(team.map((m) => [m.id, m.name]));
  const activeCount = countActiveFilters(filters);
  const chips = buildChips(filters, onFiltersChange, statusLabels, teamById);

  return (
    <div className="mb-4">
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
        <div className="relative flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-navy-100/30" />
          <input
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            placeholder="Pesquisar tarefas..."
            aria-label="Pesquisar tarefas"
            className="w-full rounded-lg border border-white/10 bg-navy-950/60 py-2 pl-10 pr-8 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-400/60 focus:outline-none"
          />
          {inputValue && (
            <button
              type="button"
              onClick={() => setInputValue("")}
              aria-label="Limpar pesquisa"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-navy-100/40 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => setShowFilters(true)}
          className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm font-medium text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white"
        >
          <SlidersHorizontal className="h-4 w-4" />
          Filtros
          {activeCount > 0 && (
            <span
              className={`inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-gradient-to-r ${accent.badge} px-1 text-[10px] font-bold text-white`}
            >
              {activeCount}
            </span>
          )}
        </button>

        <select
          value={sort}
          onChange={(e) => onSortChange(e.target.value as TaskSortKey)}
          aria-label="Ordenar por"
          className="rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-emerald-400/60 focus:outline-none"
        >
          {TASK_SORT_KEYS.map((key) => (
            <option key={key} value={key} className="bg-navy-950">
              {TASK_SORT_LABELS[key]}
            </option>
          ))}
        </select>

        <button
          type="button"
          onClick={onManageTemplates}
          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-2 text-xs font-medium text-navy-100/50 transition-colors hover:text-white sm:ml-auto"
          title="Gerenciar modelos de checklist"
        >
          <ClipboardList className="h-3.5 w-3.5" />
          Modelos de checklist
        </button>
      </div>

      {chips.length > 0 && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {chips.map((chip) => (
            <button
              key={chip.key}
              type="button"
              onClick={chip.remove}
              className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-navy-100/70 transition-colors hover:bg-white/10 hover:text-white"
            >
              {chip.label}
              <X className="h-3 w-3" />
            </button>
          ))}
          <button
            type="button"
            onClick={() => onFiltersChange(EMPTY_BOARD_FILTERS)}
            className="text-[11px] text-navy-100/40 underline-offset-2 hover:text-white hover:underline"
          >
            Limpar tudo
          </button>
        </div>
      )}

      <FiltersPanel
        open={showFilters}
        onClose={() => setShowFilters(false)}
        filters={filters}
        onApply={onFiltersChange}
        statusOptions={statusOptions}
        team={team}
        allTags={allTags}
        accent={accent}
      />
    </div>
  );
}
