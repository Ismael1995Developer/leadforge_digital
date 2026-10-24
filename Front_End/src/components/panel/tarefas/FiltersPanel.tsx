"use client";

import { useEffect, useState } from "react";
import { Modal } from "@frontend/components/panel/Modal";
import {
  EMPTY_BOARD_FILTERS,
  PRIORITIES,
  PRIORITY_LABELS,
  TASK_TYPES,
  TASK_TYPE_LABELS,
  type Priority,
  type TaskBoardFilters,
  type TaskStatus,
  type TaskType,
} from "@backend/lib/tarefas/types";
import type { KanbanColumn, SpaceAccent } from "@backend/lib/spaces/config";

interface TeamMember {
  id: string;
  name: string;
}

const checkboxCls = "h-3.5 w-3.5 shrink-0 accent-emerald-500";
const sectionTitleCls =
  "mb-2 text-xs font-semibold uppercase tracking-wider text-navy-100/50";
const dateInputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-2.5 py-1.5 text-xs text-white focus:border-emerald-400/60 focus:outline-none";

function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value)
    ? list.filter((v) => v !== value)
    : [...list, value];
}

export function FiltersPanel({
  open,
  onClose,
  filters,
  onApply,
  statusOptions,
  team,
  allTags,
  accent,
}: {
  open: boolean;
  onClose: () => void;
  filters: TaskBoardFilters;
  onApply: (filters: TaskBoardFilters) => void;
  statusOptions: KanbanColumn[];
  team: TeamMember[];
  allTags: string[];
  accent: SpaceAccent;
}) {
  const [draft, setDraft] = useState<TaskBoardFilters>(filters);

  // Reabre sempre refletindo os filtros aplicados atualmente (edições
  // descartadas se o usuário fechar sem clicar em "Aplicar filtros").
  useEffect(() => {
    if (open) setDraft(filters);
  }, [open, filters]);

  if (!open) return null;

  const apply = () => {
    onApply(draft);
    onClose();
  };
  const clear = () => {
    onApply(EMPTY_BOARD_FILTERS);
    onClose();
  };

  return (
    <Modal title="Filtros" onClose={onClose}>
      <div className="max-h-[65vh] space-y-5 overflow-y-auto pr-1">
        {/* Status */}
        <div>
          <p className={sectionTitleCls}>Status</p>
          <div className="flex flex-wrap gap-3">
            {statusOptions.map((col) => (
              <label
                key={col.status}
                className="flex items-center gap-1.5 text-xs text-navy-100/70"
              >
                <input
                  type="checkbox"
                  className={checkboxCls}
                  checked={draft.status.includes(col.status)}
                  onChange={() =>
                    setDraft((d) => ({
                      ...d,
                      status: toggle<TaskStatus>(d.status, col.status),
                    }))
                  }
                />
                {col.label}
              </label>
            ))}
          </div>
        </div>

        {/* Prioridade */}
        <div>
          <p className={sectionTitleCls}>Prioridade</p>
          <div className="flex flex-wrap gap-3">
            {PRIORITIES.map((p) => (
              <label
                key={p}
                className="flex items-center gap-1.5 text-xs text-navy-100/70"
              >
                <input
                  type="checkbox"
                  className={checkboxCls}
                  checked={draft.priority.includes(p)}
                  onChange={() =>
                    setDraft((d) => ({
                      ...d,
                      priority: toggle<Priority>(d.priority, p),
                    }))
                  }
                />
                {PRIORITY_LABELS[p]}
              </label>
            ))}
          </div>
        </div>

        {/* Tipo de atividade — filtrar por "Follow-up" dá a fila de follow-up (CRM §10) */}
        <div>
          <p className={sectionTitleCls}>Tipo de atividade</p>
          <div className="flex flex-wrap gap-3">
            {TASK_TYPES.map((t) => (
              <label
                key={t}
                className="flex items-center gap-1.5 text-xs text-navy-100/70"
              >
                <input
                  type="checkbox"
                  className={checkboxCls}
                  checked={draft.type.includes(t)}
                  onChange={() =>
                    setDraft((d) => ({
                      ...d,
                      type: toggle<TaskType>(d.type, t),
                    }))
                  }
                />
                {TASK_TYPE_LABELS[t]}
              </label>
            ))}
          </div>
        </div>

        {/* Responsável */}
        {team.length > 0 && (
          <div>
            <p className={sectionTitleCls}>Responsável</p>
            <div className="flex flex-wrap gap-3">
              {team.map((m) => (
                <label
                  key={m.id}
                  className="flex items-center gap-1.5 text-xs text-navy-100/70"
                >
                  <input
                    type="checkbox"
                    className={checkboxCls}
                    checked={draft.assigneeId.includes(m.id)}
                    onChange={() =>
                      setDraft((d) => ({
                        ...d,
                        assigneeId: toggle(d.assigneeId, m.id),
                      }))
                    }
                  />
                  {m.name}
                </label>
              ))}
            </div>
          </div>
        )}

        {/* Etiquetas */}
        {allTags.length > 0 && (
          <div>
            <p className={sectionTitleCls}>Etiquetas</p>
            <div className="flex flex-wrap gap-3">
              {allTags.map((tag) => (
                <label
                  key={tag}
                  className="flex items-center gap-1.5 text-xs text-navy-100/70"
                >
                  <input
                    type="checkbox"
                    className={checkboxCls}
                    checked={draft.tags.includes(tag)}
                    onChange={() =>
                      setDraft((d) => ({ ...d, tags: toggle(d.tags, tag) }))
                    }
                  />
                  {tag}
                </label>
              ))}
            </div>
          </div>
        )}

        {/* Datas */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <p className={sectionTitleCls}>Data de criação</p>
            <div className="flex items-center gap-2">
              <input
                type="date"
                className={dateInputCls}
                value={draft.createdFrom ?? ""}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    createdFrom: e.target.value || undefined,
                  }))
                }
              />
              <span className="text-navy-100/30">–</span>
              <input
                type="date"
                className={dateInputCls}
                value={draft.createdTo ?? ""}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    createdTo: e.target.value || undefined,
                  }))
                }
              />
            </div>
          </div>
          <div>
            <p className={sectionTitleCls}>Data de vencimento</p>
            <div className="flex items-center gap-2">
              <input
                type="date"
                className={dateInputCls}
                value={draft.dueFrom ?? ""}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    dueFrom: e.target.value || undefined,
                  }))
                }
              />
              <span className="text-navy-100/30">–</span>
              <input
                type="date"
                className={dateInputCls}
                value={draft.dueTo ?? ""}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    dueTo: e.target.value || undefined,
                  }))
                }
              />
            </div>
          </div>
        </div>

        {/* Atalhos de prazo */}
        <div>
          <p className={sectionTitleCls}>Prazo</p>
          <div className="flex flex-wrap gap-3">
            <label className="flex items-center gap-1.5 text-xs text-navy-100/70">
              <input
                type="checkbox"
                className={checkboxCls}
                checked={draft.overdue}
                onChange={() =>
                  setDraft((d) => ({ ...d, overdue: !d.overdue }))
                }
              />
              Atrasadas
            </label>
            <label className="flex items-center gap-1.5 text-xs text-navy-100/70">
              <input
                type="checkbox"
                className={checkboxCls}
                checked={draft.dueToday}
                onChange={() =>
                  setDraft((d) => ({ ...d, dueToday: !d.dueToday }))
                }
              />
              Vencem hoje
            </label>
            <label className="flex items-center gap-1.5 text-xs text-navy-100/70">
              <input
                type="checkbox"
                className={checkboxCls}
                checked={draft.dueThisWeek}
                onChange={() =>
                  setDraft((d) => ({ ...d, dueThisWeek: !d.dueThisWeek }))
                }
              />
              Vencem esta semana
            </label>
            <label className="flex items-center gap-1.5 text-xs text-navy-100/70">
              <input
                type="checkbox"
                className={checkboxCls}
                checked={draft.noDueDate}
                onChange={() =>
                  setDraft((d) => ({ ...d, noDueDate: !d.noDueDate }))
                }
              />
              Sem prazo
            </label>
          </div>
        </div>

        {/* Projeto */}
        <div>
          <p className={sectionTitleCls}>Projeto</p>
          <label className="flex items-center gap-1.5 text-xs text-navy-100/70">
            <input
              type="checkbox"
              className={checkboxCls}
              checked={draft.hasProject}
              onChange={() =>
                setDraft((d) => ({ ...d, hasProject: !d.hasProject }))
              }
            />
            Com projeto vinculado
          </label>
        </div>

        {/* Checklist */}
        <div>
          <p className={sectionTitleCls}>Checklist</p>
          <div className="flex flex-wrap gap-3">
            <label className="flex items-center gap-1.5 text-xs text-navy-100/70">
              <input
                type="checkbox"
                className={checkboxCls}
                checked={draft.hasChecklist}
                onChange={() =>
                  setDraft((d) => ({ ...d, hasChecklist: !d.hasChecklist }))
                }
              />
              Com checklist
            </label>
            <label className="flex items-center gap-1.5 text-xs text-navy-100/70">
              <input
                type="checkbox"
                className={checkboxCls}
                checked={draft.checklistPending}
                onChange={() =>
                  setDraft((d) => ({
                    ...d,
                    checklistPending: !d.checklistPending,
                  }))
                }
              />
              Checklist pendente
            </label>
            <label className="flex items-center gap-1.5 text-xs text-navy-100/70">
              <input
                type="checkbox"
                className={checkboxCls}
                checked={draft.checklistDone}
                onChange={() =>
                  setDraft((d) => ({ ...d, checklistDone: !d.checklistDone }))
                }
              />
              Checklist concluído
            </label>
          </div>
        </div>
      </div>

      <div className="mt-5 flex justify-end gap-3 border-t border-white/10 pt-4">
        <button
          type="button"
          onClick={clear}
          className="rounded-lg px-4 py-2 text-sm font-medium text-navy-100/60 transition-colors hover:text-white"
        >
          Limpar filtros
        </button>
        <button
          type="button"
          onClick={apply}
          className={`rounded-lg bg-gradient-to-r ${accent.badge} px-5 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]`}
        >
          Aplicar filtros
        </button>
      </div>
    </Modal>
  );
}
