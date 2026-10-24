"use client";

/**
 * Reuniões do projeto na Visão Geral (MyFamily C2).
 *
 * Lista as reuniões vinculadas (N reuniões → 1 projeto) e permite vincular
 * uma reunião EXISTENTE do espaço. A criação de projeto a partir de reunião
 * continua no encerramento da reunião, sem mudança aqui.
 */

import { useState } from "react";
import { Link2, Loader2, Presentation } from "lucide-react";
import type {
  LinkableMeetingDTO,
  ProjectMeetingRowDTO,
} from "@backend/lib/planejamentos/workspace";
import { MEETING_STATUS_LABELS } from "@backend/lib/reunioes/types";
import { fmtDuration } from "@backend/lib/tarefas/time";
import { fmtInstantDate } from "./labels";

export function ProjetoReunioes({
  projectId,
  meetings,
  onLinked,
  canLink,
}: {
  projectId: string;
  meetings: ProjectMeetingRowDTO[];
  onLinked: () => void;
  /** Vincular muda a estrutura do projeto: admin (a rota também exige). */
  canLink: boolean;
}) {
  const [candidates, setCandidates] = useState<LinkableMeetingDTO[] | null>(
    null,
  );
  const [open, setOpen] = useState(false);
  const [meetingId, setMeetingId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function openPicker() {
    setOpen(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/painel/planejamentos/${projectId}/reunioes`,
      );
      const j = await res.json().catch(() => null);
      if (!res.ok || !Array.isArray(j?.meetings)) {
        setError(j?.error || "Não foi possível carregar as reuniões.");
        return;
      }
      setCandidates(j.meetings);
    } catch {
      setError("Sem resposta do servidor.");
    }
  }

  async function link() {
    if (!meetingId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/painel/planejamentos/${projectId}/reunioes`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ meetingId }),
        },
      );
      const j = await res.json().catch(() => null);
      if (!res.ok) {
        setError(j?.error || "Não foi possível vincular a reunião.");
        return;
      }
      setOpen(false);
      setMeetingId("");
      setCandidates(null);
      onLinked();
    } catch {
      setError("Falha de conexão.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-label="Reuniões"
      className="rounded-xl border border-white/10 bg-white/5 p-4"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-navy-100/50">
          <Presentation className="h-4 w-4" aria-hidden />
          Reuniões
        </h3>
        {canLink && !open && (
          <button
            type="button"
            onClick={openPicker}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-navy-100/60 hover:bg-white/5 hover:text-white"
          >
            <Link2 className="h-3.5 w-3.5" aria-hidden />
            Vincular reunião existente
          </button>
        )}
      </div>

      {meetings.length === 0 ? (
        <p className="text-sm text-navy-100/40">Nenhuma reunião vinculada.</p>
      ) : (
        <ul className="space-y-1.5">
          {meetings.map((m) => (
            <li
              key={m.id}
              className="flex flex-wrap items-baseline justify-between gap-2 text-sm"
            >
              <span className="font-medium text-white">{m.title}</span>
              <span className="text-xs text-navy-100/60">
                {fmtInstantDate(m.startedAt)} ·{" "}
                {MEETING_STATUS_LABELS[m.status]}
                {m.durationSeconds > 0
                  ? ` · ${fmtDuration(m.durationSeconds)}`
                  : ""}
              </span>
            </li>
          ))}
        </ul>
      )}

      {open && (
        <div className="mt-3 space-y-2 rounded-lg border border-white/10 bg-navy-950/40 p-3">
          {!candidates && !error ? (
            <p className="text-xs text-navy-100/40">Carregando reuniões…</p>
          ) : candidates && candidates.length === 0 ? (
            <p className="text-xs text-navy-100/50">
              Nenhuma reunião sem projeto neste espaço.
            </p>
          ) : candidates ? (
            <>
              <label
                htmlFor={`reuniao-${projectId}`}
                className="mb-1 block text-xs font-medium text-navy-100/60"
              >
                Reunião
              </label>
              <select
                id={`reuniao-${projectId}`}
                className="w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white"
                value={meetingId}
                onChange={(e) => setMeetingId(e.target.value)}
              >
                <option value="">Selecione…</option>
                {candidates.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title} — {fmtInstantDate(m.startedAt)}
                  </option>
                ))}
              </select>
            </>
          ) : null}
          {error && (
            <p role="alert" className="text-xs text-red-300">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={link}
              disabled={!meetingId || busy}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-500/90 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Vincular
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setError(null);
              }}
              className="rounded-lg border border-white/10 px-3 py-1.5 text-xs text-navy-100/70 hover:bg-white/5"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
