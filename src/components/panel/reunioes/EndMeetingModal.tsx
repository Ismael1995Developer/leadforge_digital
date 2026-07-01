"use client";

import { useMemo, useState } from "react";
import { Loader2, StopCircle } from "lucide-react";
import { Modal } from "@/components/panel/Modal";
import { useTaskTimer } from "@/lib/tarefas/timer-context";
import { PRIORITIES, PRIORITY_LABELS } from "@/lib/tarefas/types";
import type { Priority } from "@/lib/tarefas/types";
import type {
  GeneratedTaskMode,
  GeneratedTaskSpec,
  MeetingItem,
} from "@/lib/reunioes/types";
import type { SpaceConfig } from "@/lib/spaces/config";

interface RowState {
  mode: GeneratedTaskMode;
  dueDate: string;
  priority: Priority;
}

const MODE_LABELS: Record<GeneratedTaskMode, string> = {
  own: "Tarefa própria",
  group: "Agrupar",
  ignore: "Ignorar",
};

/**
 * Tela de encerramento: por item decide se vira tarefa própria (prazo/prioridade),
 * é agrupado numa tarefa única, ou é ignorado. Ao confirmar, para o cronômetro da
 * reunião e gera as tarefas.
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
  const timer = useTaskTimer();
  const [rows, setRows] = useState<Record<string, RowState>>(() =>
    Object.fromEntries(
      items.map((it) => [
        it.id,
        { mode: "own" as GeneratedTaskMode, dueDate: "", priority: "MEDIUM" },
      ]),
    ),
  );
  const [groupTitle, setGroupTitle] = useState(`Ações: ${meetingTitle}`);
  const [groupDueDate, setGroupDueDate] = useState("");
  const [groupPriority, setGroupPriority] = useState<Priority>("MEDIUM");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
        };
      });

      const res = await fetch(`/api/painel/reunioes/${meetingId}/encerrar`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          specs,
          groupTitle: counts.group > 0 ? groupTitle : undefined,
          groupDueDate: counts.group > 0 ? groupDueDate : undefined,
          groupPriority: counts.group > 0 ? groupPriority : undefined,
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
              return (
                <li
                  key={it.id}
                  className="rounded-lg border border-white/10 bg-navy-950/40 p-3"
                >
                  <p className="mb-2 text-sm text-white">{it.text}</p>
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
                          type="date"
                          value={r.dueDate}
                          onChange={(e) =>
                            setRow(it.id, { dueDate: e.target.value })
                          }
                          className="rounded-lg border border-white/10 bg-navy-950/60 px-2 py-1 text-xs text-white focus:border-emerald-400/60 focus:outline-none"
                        />
                        <select
                          value={r.priority}
                          onChange={(e) =>
                            setRow(it.id, {
                              priority: e.target.value as Priority,
                            })
                          }
                          className="rounded-lg border border-white/10 bg-navy-950/60 px-2 py-1 text-xs text-white focus:border-emerald-400/60 focus:outline-none"
                        >
                          {PRIORITIES.map((p) => (
                            <option key={p} value={p}>
                              {PRIORITY_LABELS[p]}
                            </option>
                          ))}
                        </select>
                      </>
                    )}
                  </div>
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
                className="rounded-lg border border-white/10 bg-navy-950/60 px-2 py-1 text-xs text-white focus:border-emerald-400/60 focus:outline-none"
              />
              <select
                value={groupPriority}
                onChange={(e) => setGroupPriority(e.target.value as Priority)}
                className="rounded-lg border border-white/10 bg-navy-950/60 px-2 py-1 text-xs text-white focus:border-emerald-400/60 focus:outline-none"
              >
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {PRIORITY_LABELS[p]}
                  </option>
                ))}
              </select>
            </div>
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
            disabled={saving}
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
