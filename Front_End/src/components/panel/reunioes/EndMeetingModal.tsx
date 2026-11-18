"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, StopCircle } from "lucide-react";
import { Modal } from "@frontend/components/panel/Modal";
import { useTaskTimerActions } from "@backend/lib/tarefas/timer-context";
import { PRIORITIES, PRIORITY_LABELS } from "@backend/lib/tarefas/types";
import type { Priority } from "@backend/lib/tarefas/types";
import type {
  GeneratedTaskMode,
  GeneratedTaskSpec,
  MeetingActionMode,
  MeetingItem,
  ProjectComplexity,
} from "@backend/lib/reunioes/types";
import type { SpaceConfig } from "@backend/lib/spaces/config";
import {
  DateShortcuts,
  TASK_DATE_PRESETS,
  PROJECT_DURATION_PRESETS,
} from "@frontend/components/ui/DateShortcuts";
import {
  addCalendarMonths,
  addDays,
  toDateInputValue,
} from "@backend/lib/shared/dates";
import {
  PROJECT_COMPLEXITIES,
  PROJECT_COMPLEXITY_LABELS,
  PROJECT_COMPLEXITY_SUGGESTIONS,
} from "@backend/lib/planejamentos/complexity";

interface TeamMember {
  id: string;
  name: string;
}

interface RowState {
  mode: GeneratedTaskMode;
  dueDate: string;
  priority: Priority;
  /** Evolução MyFamily (space.showMeetingProjectPlanning). */
  title: string;
  assigneeId: string;
  note: string;
  includeInProjectPlan: boolean;
}

const MODE_LABELS: Record<GeneratedTaskMode, string> = {
  own: "Tarefa própria",
  group: "Agrupar",
  ignore: "Ignorar",
};

const ACTION_MODE_LABELS: Record<MeetingActionMode, string> = {
  tasks: "Criar tarefas",
  project: "Criar planejamento de projeto",
  both: "Criar ambos",
};

const inputCls =
  "rounded-lg border border-white/10 bg-navy-950/60 px-2 py-1 text-xs text-white focus:border-emerald-400/60 focus:outline-none";

/**
 * Tela de encerramento: por item decide se vira tarefa própria (prazo/
 * prioridade), é agrupado numa tarefa única, ou é ignorado. Ao confirmar,
 * para o cronômetro da reunião e gera as tarefas.
 *
 * Evolução MyFamily (space.showMeetingProjectPlanning): adiciona a ação
 * "Gerar ações da reunião" (Criar tarefas / Criar planejamento de projeto /
 * Criar ambos), título/responsável/observação editáveis por item, atalhos
 * de prazo, e a seção de plano de projeto (nome + duração rápida). Nos
 * demais espaços, esta tela continua idêntica à anterior — nada do que
 * segue é renderizado ou enviado no payload.
 */
export function EndMeetingModal({
  space,
  meetingId,
  meetingTitle,
  anchorTaskId,
  items,
  onCancel,
  onEnded,
}: {
  space: SpaceConfig;
  meetingId: string;
  meetingTitle: string;
  anchorTaskId: string;
  items: MeetingItem[];
  onCancel: () => void;
  onEnded: () => void;
}) {
  const timer = useTaskTimerActions();
  const showProjectPlanning = Boolean(space.showMeetingProjectPlanning);

  const [rows, setRows] = useState<Record<string, RowState>>(() =>
    Object.fromEntries(
      items.map((it) => [
        it.id,
        {
          mode: "own" as GeneratedTaskMode,
          dueDate: "",
          priority: "MEDIUM" as Priority,
          title: it.text,
          assigneeId: "",
          note: it.note ?? "",
          includeInProjectPlan: true,
        },
      ]),
    ),
  );
  const [groupTitle, setGroupTitle] = useState(`Ações: ${meetingTitle}`);
  const [groupDueDate, setGroupDueDate] = useState("");
  const [groupPriority, setGroupPriority] = useState<Priority>("MEDIUM");
  const [groupAssigneeId, setGroupAssigneeId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [team, setTeam] = useState<TeamMember[]>([]);
  useEffect(() => {
    if (!showProjectPlanning) return;
    fetch("/api/painel/equipe")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.team) setTeam(j.team as TeamMember[]);
      })
      .catch(() => {});
  }, [showProjectPlanning]);

  // "Gerar ações da reunião" — default "tasks" = comportamento anterior.
  const [actionMode, setActionMode] = useState<MeetingActionMode>("tasks");
  const wantsProjectPlan = actionMode === "project" || actionMode === "both";

  const [projectName, setProjectName] = useState(meetingTitle);
  const [projectStartDate, setProjectStartDate] = useState(() =>
    toDateInputValue(new Date()),
  );
  const [projectEndDate, setProjectEndDate] = useState("");
  const projectEndInputRef = useRef<HTMLInputElement>(null);
  // Complexidade só SUGERE (sem IA) — aplicar preenche baseline/prazo, mas
  // os dois continuam livremente editáveis depois (ver complexity.ts).
  const [projectComplexity, setProjectComplexity] = useState<
    ProjectComplexity | undefined
  >(undefined);
  const [projectEstimatedHours, setProjectEstimatedHours] = useState("");

  const applyComplexity = (c: ProjectComplexity) => {
    const suggestion = PROJECT_COMPLEXITY_SUGGESTIONS[c];
    setProjectComplexity(c);
    setProjectEstimatedHours(String(suggestion.plannedEstimatedMinutes / 60));
    // Mesmo cálculo de DateShortcuts (addDays/addCalendarMonths a partir do
    // início já escolhido) — o preset em si vem de PROJECT_DURATION_PRESETS,
    // nunca duplicado aqui.
    const base = projectStartDate
      ? new Date(`${projectStartDate}T00:00:00`)
      : new Date();
    const { durationPreset: preset } = suggestion;
    const target =
      preset.months !== undefined
        ? addCalendarMonths(base, preset.months)
        : addDays(base, preset.days ?? 0);
    setProjectEndDate(toDateInputValue(target));
  };

  const setRow = (id: string, patch: Partial<RowState>) =>
    setRows((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));

  const counts = useMemo(() => {
    let own = 0;
    let group = 0;
    for (const it of items) {
      const m = rows[it.id]?.mode;
      if (m === "own") own++;
      else if (m === "group") group++;
    }
    return { own, group };
  }, [rows, items]);

  const confirm = async () => {
    setSaving(true);
    setError(null);
    try {
      // Para o cronômetro da reunião antes de encerrar (grava a última sessão
      // na tarefa-âncora, que vira a duração final).
      if (anchorTaskId) await timer.stop(anchorTaskId);

      const specs: GeneratedTaskSpec[] = items.map((it) => {
        const r = rows[it.id];
        return {
          itemId: it.id,
          mode: r.mode,
          ...(r.mode === "own" && r.dueDate ? { dueDate: r.dueDate } : {}),
          ...(r.mode === "own" ? { priority: r.priority } : {}),
          ...(showProjectPlanning && r.mode === "own"
            ? {
                ...(r.title.trim() && r.title.trim() !== it.text
                  ? { title: r.title.trim() }
                  : {}),
                ...(r.assigneeId ? { assigneeId: r.assigneeId } : {}),
                ...(r.note.trim() && r.note.trim() !== (it.note ?? "")
                  ? { note: r.note.trim() }
                  : {}),
              }
            : {}),
          ...(showProjectPlanning && wantsProjectPlan
            ? { includeInProjectPlan: r.includeInProjectPlan }
            : {}),
        };
      });

      // Cliente só sugere/converte pra minutos — backend valida de novo
      // (nunca confia neste cálculo). Vazio/negativo/não numérico = omitido,
      // não enviado como 0.
      const parsedHours = Number(projectEstimatedHours);
      const plannedEstimatedMinutes =
        projectEstimatedHours.trim() &&
        Number.isFinite(parsedHours) &&
        parsedHours >= 0
          ? Math.round(parsedHours * 60)
          : undefined;

      const res = await fetch(`/api/painel/reunioes/${meetingId}/encerrar`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          specs,
          groupTitle: counts.group > 0 ? groupTitle : undefined,
          groupDueDate: counts.group > 0 ? groupDueDate : undefined,
          groupPriority: counts.group > 0 ? groupPriority : undefined,
          ...(showProjectPlanning && counts.group > 0 && groupAssigneeId
            ? { groupAssigneeId }
            : {}),
          ...(showProjectPlanning ? { actionMode } : {}),
          ...(showProjectPlanning && wantsProjectPlan
            ? {
                projectPlan: {
                  name: projectName.trim() || meetingTitle,
                  startDate: projectStartDate,
                  endDate: projectEndDate || projectStartDate,
                  ...(projectComplexity
                    ? { complexity: projectComplexity }
                    : {}),
                  ...(plannedEstimatedMinutes !== undefined
                    ? { plannedEstimatedMinutes }
                    : {}),
                },
              }
            : {}),
        }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        setError(j.error ?? "Não foi possível encerrar a reunião.");
        return;
      }
      onEnded();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title="Encerrar reunião" onClose={onCancel}>
      <div className="space-y-5">
        {showProjectPlanning && (
          <div className="rounded-lg border border-white/10 bg-white/[.02] p-3">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-navy-100/50">
              Gerar ações da reunião
            </p>
            <div className="inline-flex flex-wrap overflow-hidden rounded-lg border border-white/10">
              {(["tasks", "project", "both"] as MeetingActionMode[]).map(
                (m) => (
                  <button
                    type="button"
                    key={m}
                    onClick={() => setActionMode(m)}
                    className={`px-3 py-1.5 text-xs font-medium transition-colors ${
                      actionMode === m
                        ? "bg-emerald-400/20 text-emerald-200"
                        : "text-navy-100/50 hover:bg-white/5"
                    }`}
                  >
                    {ACTION_MODE_LABELS[m]}
                  </button>
                ),
              )}
            </div>
          </div>
        )}

        <p className="text-sm text-navy-100/60">
          Defina o destino de cada item. Itens marcados como{" "}
          <strong className="text-white">Tarefa própria</strong> viram tarefas
          individuais; os de <strong className="text-white">Agrupar</strong>{" "}
          entram numa tarefa única com checklist.
        </p>

        {items.length === 0 ? (
          <p className="rounded-lg border border-white/5 bg-white/[.02] p-4 text-center text-sm text-navy-100/40">
            Nenhum item no checklist — a reunião será só registrada (com o
            tempo).
          </p>
        ) : (
          <ul className="space-y-2">
            {items.map((it) => {
              const r = rows[it.id];
              const dueDateRef = { current: null } as {
                current: HTMLInputElement | null;
              };
              return (
                <li
                  key={it.id}
                  className="rounded-lg border border-white/10 bg-navy-950/40 p-3"
                >
                  {showProjectPlanning && r.mode === "own" ? (
                    <input
                      type="text"
                      value={r.title}
                      onChange={(e) => setRow(it.id, { title: e.target.value })}
                      className="mb-2 w-full rounded-lg border border-white/10 bg-navy-950/60 px-2 py-1 text-sm text-white focus:border-emerald-400/60 focus:outline-none"
                      placeholder="Título da tarefa"
                    />
                  ) : (
                    <p className="mb-2 text-sm text-white">{it.text}</p>
                  )}
                  {it.note && (
                    <p className="mb-2 text-xs text-navy-100/40">{it.note}</p>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex overflow-hidden rounded-lg border border-white/10">
                      {(["own", "group", "ignore"] as GeneratedTaskMode[]).map(
                        (m) => (
                          <button
                            type="button"
                            key={m}
                            onClick={() => setRow(it.id, { mode: m })}
                            className={`px-2.5 py-1 text-xs font-medium transition-colors ${
                              r.mode === m
                                ? "bg-emerald-400/20 text-emerald-200"
                                : "text-navy-100/50 hover:bg-white/5"
                            }`}
                          >
                            {MODE_LABELS[m]}
                          </button>
                        ),
                      )}
                    </div>
                    {r.mode === "own" && (
                      <>
                        <input
                          ref={(el) => {
                            dueDateRef.current = el;
                          }}
                          type="date"
                          value={r.dueDate}
                          onChange={(e) =>
                            setRow(it.id, { dueDate: e.target.value })
                          }
                          className={inputCls}
                        />
                        <select
                          value={r.priority}
                          onChange={(e) =>
                            setRow(it.id, {
                              priority: e.target.value as Priority,
                            })
                          }
                          className={inputCls}
                        >
                          {PRIORITIES.map((p) => (
                            <option key={p} value={p}>
                              {PRIORITY_LABELS[p]}
                            </option>
                          ))}
                        </select>
                        {showProjectPlanning && (
                          <select
                            value={r.assigneeId}
                            onChange={(e) =>
                              setRow(it.id, { assigneeId: e.target.value })
                            }
                            className={inputCls}
                          >
                            <option value="">Sem responsável</option>
                            {team.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.name}
                              </option>
                            ))}
                          </select>
                        )}
                      </>
                    )}
                    {showProjectPlanning && wantsProjectPlan && (
                      <label className="inline-flex items-center gap-1.5 text-xs text-navy-100/60">
                        <input
                          type="checkbox"
                          checked={r.includeInProjectPlan}
                          onChange={(e) =>
                            setRow(it.id, {
                              includeInProjectPlan: e.target.checked,
                            })
                          }
                        />
                        Incluir no planejamento do projeto
                      </label>
                    )}
                  </div>
                  {showProjectPlanning && r.mode === "own" && (
                    <div className="mt-2 space-y-1.5">
                      <DateShortcuts
                        presets={TASK_DATE_PRESETS}
                        onPick={(iso) => setRow(it.id, { dueDate: iso })}
                        customInputRef={dueDateRef}
                      />
                      <input
                        type="text"
                        value={r.note}
                        onChange={(e) =>
                          setRow(it.id, { note: e.target.value })
                        }
                        placeholder="Observação (opcional)"
                        className="w-full rounded-lg border border-white/10 bg-navy-950/60 px-2 py-1 text-xs text-white placeholder:text-navy-100/30 focus:border-emerald-400/60 focus:outline-none"
                      />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {/* Config da tarefa agrupada */}
        {counts.group > 0 && (
          <div className="rounded-lg border border-white/10 bg-white/[.02] p-3">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-navy-100/50">
              Tarefa agrupada ({counts.group} item(ns))
            </p>
            <input
              type="text"
              value={groupTitle}
              onChange={(e) => setGroupTitle(e.target.value)}
              placeholder="Título da tarefa agrupada"
              className="mb-2 w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-400/60 focus:outline-none"
            />
            <div className="flex flex-wrap gap-2">
              <input
                type="date"
                value={groupDueDate}
                onChange={(e) => setGroupDueDate(e.target.value)}
                className={inputCls}
              />
              <select
                value={groupPriority}
                onChange={(e) => setGroupPriority(e.target.value as Priority)}
                className={inputCls}
              >
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {PRIORITY_LABELS[p]}
                  </option>
                ))}
              </select>
              {showProjectPlanning && (
                <select
                  value={groupAssigneeId}
                  onChange={(e) => setGroupAssigneeId(e.target.value)}
                  className={inputCls}
                >
                  <option value="">Sem responsável</option>
                  {team.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>
        )}

        {/* Plano de projeto */}
        {showProjectPlanning && wantsProjectPlan && (
          <div className="rounded-lg border border-emerald-400/20 bg-emerald-400/[.04] p-3">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-emerald-200/70">
              Planejamento de projeto
            </p>
            <input
              type="text"
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              placeholder="Nome do projeto"
              className="mb-2 w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-400/60 focus:outline-none"
            />

            <div className="mb-2">
              <p className="mb-1 text-xs text-navy-100/50">Complexidade</p>
              <div className="mb-1.5 inline-flex overflow-hidden rounded-lg border border-white/10">
                {PROJECT_COMPLEXITIES.map((c) => (
                  <button
                    type="button"
                    key={c}
                    onClick={() => applyComplexity(c)}
                    className={`px-2.5 py-1 text-xs font-medium transition-colors ${
                      projectComplexity === c
                        ? "bg-emerald-400/20 text-emerald-200"
                        : "text-navy-100/50 hover:bg-white/5"
                    }`}
                  >
                    {PROJECT_COMPLEXITY_LABELS[c]}
                  </button>
                ))}
              </div>
              {projectComplexity && (
                <p className="text-xs text-navy-100/40">
                  Sugestão{" "}
                  {
                    PROJECT_COMPLEXITY_SUGGESTIONS[projectComplexity]
                      .durationPreset.label
                  }{" "}
                  ·{" "}
                  {PROJECT_COMPLEXITY_SUGGESTIONS[projectComplexity]
                    .plannedEstimatedMinutes / 60}
                  h
                </p>
              )}
            </div>

            <div className="mb-2 flex items-center gap-2">
              <label
                className="text-xs text-navy-100/50"
                htmlFor="project-estimated-hours"
              >
                Estimativa inicial
              </label>
              <input
                id="project-estimated-hours"
                type="number"
                min={0}
                value={projectEstimatedHours}
                onChange={(e) => setProjectEstimatedHours(e.target.value)}
                className={`${inputCls} w-20`}
              />
              <span className="text-xs text-navy-100/50">horas</span>
            </div>

            <div className="mb-2 flex flex-wrap items-center gap-2">
              <label className="text-xs text-navy-100/50">Início</label>
              <input
                type="date"
                value={projectStartDate}
                onChange={(e) => {
                  setProjectStartDate(e.target.value);
                  // Recalcula o término se ele já tinha sido escolhido por
                  // atalho (mantém a MESMA duração, só desloca o início).
                }}
                className={inputCls}
              />
              <label className="text-xs text-navy-100/50">Término</label>
              <input
                ref={projectEndInputRef}
                type="date"
                value={projectEndDate}
                min={projectStartDate}
                onChange={(e) => setProjectEndDate(e.target.value)}
                className={inputCls}
              />
            </div>
            <DateShortcuts
              presets={PROJECT_DURATION_PRESETS}
              baseDate={
                projectStartDate
                  ? new Date(`${projectStartDate}T00:00:00`)
                  : undefined
              }
              onPick={(iso) => setProjectEndDate(iso)}
              customInputRef={projectEndInputRef}
            />
            {!projectEndDate && (
              <p className="mt-1.5 text-xs text-navy-100/40">
                Escolha uma duração ou informe o término manualmente.
              </p>
            )}
          </div>
        )}

        <p className="text-xs text-navy-100/40">
          {counts.own} tarefa(s) própria(s)
          {counts.group > 0 ? " + 1 tarefa agrupada" : ""} serão criadas.
        </p>

        {error && <p className="text-sm text-red-400">{error}</p>}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg px-4 py-2 text-sm font-medium text-navy-100/60 transition-colors hover:bg-white/5"
          >
            Voltar
          </button>
          <button
            type="button"
            onClick={confirm}
            disabled={
              saving ||
              (showProjectPlanning &&
                wantsProjectPlan &&
                (!projectName.trim() || !projectEndDate))
            }
            className={`inline-flex items-center gap-2 rounded-lg bg-gradient-to-r ${space.accent.badge} px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-60`}
          >
            {saving ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <StopCircle className="h-4 w-4" />
            )}
            Encerrar e gerar tarefas
          </button>
        </div>
      </div>
    </Modal>
  );
}
