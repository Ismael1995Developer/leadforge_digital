"use client";

import { useEffect, useMemo, useState } from "react";
import { Modal } from "@frontend/components/panel/Modal";
import { AutoResizeTextarea } from "@frontend/components/ui/AutoResizeTextarea";
import type { TaskDTO } from "@backend/lib/tarefas/types";

interface TeamMember {
  id: string;
  name: string;
}

interface TaskOption {
  id: string;
  title: string;
}

export interface LancarHorasResult {
  taskId: string;
  entryId: string;
  seconds: number;
  regularSeconds: number;
  overtimeSeconds: number;
  trackedSeconds: number;
}

interface Props {
  /** Quando informado (aberto de dentro da Tarefa), a tarefa já é fixa — sem
   *  seletor. Ausente (aberto pela Jornada) → mostra o seletor de tarefa. */
  taskId?: string;
  taskTitle?: string;
  currentUserId: string;
  currentUserName: string;
  /** Só admin pode lançar hora de terceiro — colaborador comum nunca vê o
   *  seletor de executor (backend também recusa, esta é só a UX). */
  isAdmin: boolean;
  onClose: () => void;
  onSaved: (result: LancarHorasResult) => void;
}

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

function todayInput(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** "YYYY-MM-DD" + "HH:MM" (hora local do navegador) → ISO 8601 (UTC). */
function toIso(date: string, time: string): string | null {
  if (!date || !time) return null;
  const d = new Date(`${date}T${time}:00`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function LancarHorasModal({
  taskId,
  taskTitle,
  currentUserId,
  currentUserName,
  isAdmin,
  onClose,
  onSaved,
}: Props) {
  const fixedTask = Boolean(taskId);
  const [tasks, setTasks] = useState<TaskOption[]>([]);
  const [selectedTaskId, setSelectedTaskId] = useState(taskId ?? "");
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [performedById, setPerformedById] = useState(currentUserId);
  const [date, setDate] = useState(todayInput());
  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");
  const [justification, setJustification] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Tarefas do espaço ativo — só quando não veio uma tarefa fixa (aberto
  // pela Jornada). Mesmo endpoint/achatamento do board já usado em FocoView.
  useEffect(() => {
    if (fixedTask) return;
    fetch("/api/painel/tarefas")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        const board = j?.board ?? {};
        const flat = (Object.values(board) as TaskDTO[][])
          .flat()
          .map((t) => ({ id: t.id, title: t.title }))
          .sort((a, b) => a.title.localeCompare(b.title, "pt-BR"));
        setTasks(flat);
      })
      .catch(() => {});
  }, [fixedTask]);

  // Equipe do espaço ativo — só admin precisa (seletor de executor). Mesmo
  // endpoint já usado em TarefaForm/TarefasBoard — garante que só aparecem
  // usuários que o backend também vai aceitar (assertExecutorInSpace).
  useEffect(() => {
    if (!isAdmin) return;
    fetch("/api/painel/equipe")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setTeam(j?.team ?? []))
      .catch(() => {});
  }, [isAdmin]);

  const startIso = useMemo(() => toIso(date, startTime), [date, startTime]);
  const endIso = useMemo(() => toIso(date, endTime), [date, endTime]);
  const previewSeconds = useMemo(() => {
    if (!startIso || !endIso) return null;
    const s = Math.floor(
      (new Date(endIso).getTime() - new Date(startIso).getTime()) / 1000,
    );
    return s > 0 ? s : null;
  }, [startIso, endIso]);

  const save = async () => {
    setError(null);
    const effectiveTaskId = fixedTask ? taskId! : selectedTaskId;
    if (!effectiveTaskId) {
      setError("Selecione a tarefa.");
      return;
    }
    if (!startIso || !endIso) {
      setError("Informe data, hora inicial e hora final.");
      return;
    }
    if (new Date(endIso) <= new Date(startIso)) {
      setError("A hora final precisa ser depois da hora inicial.");
      return;
    }
    if (justification.trim().length < 3) {
      setError("Informe a justificativa.");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch(
        `/api/painel/tarefas/${effectiveTaskId}/tempo/manual`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...(isAdmin && performedById !== currentUserId
              ? { performedById }
              : {}),
            startedAt: startIso,
            endedAt: endIso,
            justification: justification.trim(),
          }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || "Erro ao lançar horas.");
      }
      onSaved({
        taskId: effectiveTaskId,
        entryId: json.entryId,
        seconds: json.seconds,
        regularSeconds: json.regularSeconds,
        overtimeSeconds: json.overtimeSeconds,
        trackedSeconds: json.trackedSeconds,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao lançar horas.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title="Lançar horas" onClose={onClose}>
      <div className="space-y-4">
        <div>
          <label className={labelCls} htmlFor="lh-task">
            Tarefa
          </label>
          {fixedTask ? (
            <p className="rounded-lg border border-white/5 bg-navy-950/40 px-3 py-2 text-sm text-white">
              {taskTitle}
            </p>
          ) : (
            <select
              id="lh-task"
              className={inputCls}
              value={selectedTaskId}
              onChange={(e) => setSelectedTaskId(e.target.value)}
            >
              <option value="" className="bg-navy-950">
                Selecione a tarefa
              </option>
              {tasks.map((t) => (
                <option key={t.id} value={t.id} className="bg-navy-950">
                  {t.title}
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Colaborador — só admin vê o seletor; colaborador comum nunca tem
            opção de lançar hora de terceiro (executor sempre é o próprio). */}
        {isAdmin && (
          <div>
            <label className={labelCls} htmlFor="lh-performer">
              Colaborador
            </label>
            <select
              id="lh-performer"
              className={inputCls}
              value={performedById}
              onChange={(e) => setPerformedById(e.target.value)}
            >
              <option value={currentUserId} className="bg-navy-950">
                {currentUserName} (eu)
              </option>
              {team
                .filter((m) => m.id !== currentUserId)
                .map((m) => (
                  <option key={m.id} value={m.id} className="bg-navy-950">
                    {m.name}
                  </option>
                ))}
            </select>
          </div>
        )}

        <div>
          <label className={labelCls} htmlFor="lh-date">
            Data
          </label>
          <input
            id="lh-date"
            type="date"
            className={inputCls}
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className={labelCls} htmlFor="lh-start">
              Hora inicial
            </label>
            <input
              id="lh-start"
              type="time"
              className={inputCls}
              value={startTime}
              onChange={(e) => setStartTime(e.target.value)}
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="lh-end">
              Hora final
            </label>
            <input
              id="lh-end"
              type="time"
              className={inputCls}
              value={endTime}
              onChange={(e) => setEndTime(e.target.value)}
            />
          </div>
        </div>

        {previewSeconds != null && (
          <p className="text-xs text-navy-100/40">
            Duração aproximada: {Math.floor(previewSeconds / 3600)}h
            {String(Math.floor((previewSeconds % 3600) / 60)).padStart(2, "0")}{" "}
            — o valor final e a classificação (normal/extra) são calculados pelo
            servidor ao salvar.
          </p>
        )}

        <div>
          <label className={labelCls} htmlFor="lh-justification">
            Justificativa *
          </label>
          <AutoResizeTextarea
            id="lh-justification"
            className={inputCls}
            placeholder="Ex.: trabalho executado offline, esqueci de iniciar o cronômetro..."
            value={justification}
            onChange={(e) => setJustification(e.target.value)}
            maxLength={500}
          />
        </div>

        {error && (
          <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-400">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-3 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-4 py-2 text-sm font-medium text-navy-100/60 transition-colors hover:text-white"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={save}
            disabled={saving}
            className="rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-5 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-50"
          >
            {saving ? "Salvando..." : "Lançar horas"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
