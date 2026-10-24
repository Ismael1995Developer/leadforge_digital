"use client";

import { useMemo, useState } from "react";
import { Modal } from "@frontend/components/panel/Modal";
import { fmtDuration } from "@backend/lib/tarefas/time";
import { SESSION_EDIT_REASONS } from "@backend/lib/tarefas/validation";
import type { JornadaSession } from "@backend/lib/jornada/types";

interface Props {
  session: JornadaSession;
  onClose: () => void;
  onSaved: () => void;
}

const inputCls =
  "rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

/** ISO (UTC) → valor de <input type="datetime-local"> em hora local. */
function isoToLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours(),
  )}:${pad(d.getMinutes())}`;
}

export function EditarSessaoModal({ session, onClose, onSaved }: Props) {
  const [start, setStart] = useState(() => isoToLocalInput(session.startedAt));
  const [end, setEnd] = useState(() => isoToLocalInput(session.endedAt));
  const [reasonPreset, setReasonPreset] = useState<string>(
    SESSION_EDIT_REASONS[0],
  );
  const [reasonOther, setReasonOther] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const seconds = useMemo(() => {
    const s = new Date(start).getTime();
    const e = new Date(end).getTime();
    if (Number.isNaN(s) || Number.isNaN(e)) return null;
    return Math.floor((e - s) / 1000);
  }, [start, end]);

  const isOther = reasonPreset === "Outro";
  const reason = isOther ? reasonOther.trim() : reasonPreset;

  const save = async () => {
    setError(null);
    if (seconds == null || seconds <= 0) {
      setError("O fim precisa ser depois do início.");
      return;
    }
    if (seconds > 86400) {
      setError("A sessão não pode passar de 24h.");
      return;
    }
    if (reason.length < 2) {
      setError("Informe o motivo do ajuste.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/painel/jornada/entry/${session.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          startedAt: new Date(start).toISOString(),
          endedAt: new Date(end).toISOString(),
          reason,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Erro ao salvar a sessão.");
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao salvar");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title="Corrigir sessão" onClose={onClose}>
      <div className="space-y-5">
        <div className="rounded-lg border border-white/5 bg-navy-950/40 px-3 py-2 text-sm">
          <span className="text-navy-100/50">Tarefa: </span>
          <span className="font-medium text-white">{session.taskTitle}</span>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className={labelCls} htmlFor="es-start">
              Início
            </label>
            <input
              id="es-start"
              type="datetime-local"
              value={start}
              onChange={(e) => setStart(e.target.value)}
              className={`${inputCls} w-full`}
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="es-end">
              Fim
            </label>
            <input
              id="es-end"
              type="datetime-local"
              value={end}
              onChange={(e) => setEnd(e.target.value)}
              className={`${inputCls} w-full`}
            />
          </div>
        </div>

        <div className="rounded-lg border border-white/5 bg-white/5 px-3 py-2 text-sm">
          <span className="text-navy-100/50">Duração corrigida: </span>
          <span className="font-semibold text-emerald-300">
            {seconds != null && seconds > 0 ? fmtDuration(seconds) : "—"}
          </span>
          <span className="ml-2 text-xs text-navy-100/40">
            (antes: {fmtDuration(session.seconds)})
          </span>
        </div>

        <div>
          <label className={labelCls} htmlFor="es-reason">
            Motivo do ajuste *
          </label>
          <select
            id="es-reason"
            value={reasonPreset}
            onChange={(e) => setReasonPreset(e.target.value)}
            className={`${inputCls} w-full`}
          >
            {SESSION_EDIT_REASONS.map((r) => (
              <option key={r} value={r} className="bg-navy-950">
                {r}
              </option>
            ))}
          </select>
          {isOther && (
            <input
              value={reasonOther}
              onChange={(e) => setReasonOther(e.target.value)}
              placeholder="Descreva o motivo"
              maxLength={280}
              className={`${inputCls} mt-2 w-full`}
            />
          )}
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
            {saving ? "Salvando..." : "Salvar correção"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
