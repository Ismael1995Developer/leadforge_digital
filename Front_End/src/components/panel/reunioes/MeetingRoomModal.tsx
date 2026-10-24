"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { X, Plus, Trash2, Check, Timer, StopCircle, Ban } from "lucide-react";
import { toast } from "sonner";
import { useTaskTimer } from "@backend/lib/tarefas/timer-context";
import { fmtClock } from "@backend/lib/tarefas/time";
import { EndMeetingModal } from "./EndMeetingModal";
import { CancelMeetingModal } from "./CancelMeetingModal";
import type {
  MeetingAnswer,
  MeetingDTO,
  MeetingItem,
  MeetingTemplateDTO,
} from "@backend/lib/reunioes/types";
import type { SpaceConfig } from "@backend/lib/spaces/config";

function randId(): string {
  return `it_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Sala da reunião (popup). Ao abrir, garante que o cronômetro da reunião está
 * rodando sozinho (pausa os demais). Perguntas + checklist salvam sozinhos
 * (autosave). "Encerrar" abre a tela que transforma itens em tarefas.
 */
export function MeetingRoomModal({
  space,
  meeting,
  template,
  onClose,
  onEnded,
}: {
  space: SpaceConfig;
  meeting: MeetingDTO;
  template?: MeetingTemplateDTO;
  onClose: () => void;
  onEnded: () => void;
}) {
  const timer = useTaskTimer();
  const anchorId = meeting.taskId ?? "";

  const [answers, setAnswers] = useState<MeetingAnswer[]>(meeting.answers);
  const [items, setItems] = useState<MeetingItem[]>(meeting.items);
  const [notes, setNotes] = useState(meeting.notes ?? "");
  const [newItem, setNewItem] = useState("");
  const [saved, setSaved] = useState(false);
  const [ending, setEnding] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  const seconds = timer.secondsOf(anchorId);

  // Garante o cronômetro da reunião ativo (e pausa os outros) ao abrir a sala.
  useEffect(() => {
    if (anchorId && !timer.isRunning(anchorId)) {
      void timer.startSolo(anchorId, `Reunião: ${meeting.title}`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchorId]);

  // Autosave debounced (respostas / itens / notas).
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const queueSave = useCallback(
    (next: {
      answers?: MeetingAnswer[];
      items?: MeetingItem[];
      notes?: string;
    }) => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(async () => {
        try {
          const res = await fetch(`/api/painel/reunioes/${meeting.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(next),
          });
          if (res.ok) {
            setSaved(true);
            setTimeout(() => setSaved(false), 1500);
          }
        } catch {}
      }, 800);
    },
    [meeting.id],
  );

  useEffect(() => {
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, []);

  const setAnswer = (id: string, value: string) => {
    const next = answers.map((a) => (a.id === id ? { ...a, value } : a));
    setAnswers(next);
    queueSave({ answers: next, items, notes });
  };

  const addItem = () => {
    const text = newItem.trim();
    if (!text) return;
    const next = [...items, { id: randId(), text, done: false }];
    setItems(next);
    setNewItem("");
    queueSave({ answers, items: next, notes });
  };

  const toggleItem = (id: string) => {
    const next = items.map((it) =>
      it.id === id ? { ...it, done: !it.done } : it,
    );
    setItems(next);
    queueSave({ answers, items: next, notes });
  };

  const setItemText = (id: string, text: string) => {
    const next = items.map((it) => (it.id === id ? { ...it, text } : it));
    setItems(next);
    queueSave({ answers, items: next, notes });
  };

  const setItemNote = (id: string, note: string) => {
    const next = items.map((it) => (it.id === id ? { ...it, note } : it));
    setItems(next);
    queueSave({ answers, items: next, notes });
  };

  const removeItem = (id: string) => {
    const next = items.filter((it) => it.id !== id);
    setItems(next);
    queueSave({ answers, items: next, notes });
  };

  const changeNotes = (value: string) => {
    setNotes(value);
    queueSave({ answers, items, notes: value });
  };

  const questionType = (id: string) =>
    template?.questions.find((q) => q.id === id);

  // Backend já fechou/preservou o cronômetro da Task-âncora dentro de
  // `cancelMeeting` — este `timer.stop` é só pra sincronizar o estado local
  // (para o relógio visual, sai do card de timers ativos) e é idempotente
  // se não houver mais sessão pra fechar.
  const handleCancelled = async () => {
    if (anchorId) await timer.stop(anchorId);
    toast.success("Reunião cancelada.");
    onEnded();
  };

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-4 backdrop-blur-sm sm:p-8">
        <div className="my-auto w-full max-w-3xl rounded-2xl border border-white/10 bg-navy-900 shadow-2xl">
          {/* Cabeçalho com relógio ao vivo */}
          <div className="flex items-center gap-3 border-b border-white/10 px-6 py-4">
            <span className="relative flex h-2.5 w-2.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400/70" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-400" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-lg font-bold text-white">
                {meeting.title}
              </p>
              {(meeting.clientName || meeting.dealTitle) && (
                <p className="truncate text-[11px] text-navy-100/40">
                  {[
                    meeting.clientName && `Cliente: ${meeting.clientName}`,
                    meeting.dealTitle && `Negócio: ${meeting.dealTitle}`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              )}
              <p className="flex items-center gap-1.5 font-mono text-sm tabular-nums text-emerald-300">
                <Timer className="h-3.5 w-3.5" />
                {fmtClock(seconds)}
                {saved && (
                  <span className="ml-2 inline-flex items-center gap-1 font-sans text-[11px] text-navy-100/40">
                    <Check className="h-3 w-3" /> salvo
                  </span>
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Minimizar (a reunião continua)"
              title="Minimizar — a reunião continua rodando"
              className="rounded-lg p-1 text-navy-100/50 transition-colors hover:bg-white/5 hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="max-h-[70vh] space-y-6 overflow-y-auto p-6">
            {/* Perguntas */}
            {answers.length > 0 && (
              <div className="space-y-3">
                <p className="text-xs font-semibold uppercase tracking-wider text-navy-100/50">
                  Pauta
                </p>
                {answers.map((a) => {
                  const q = questionType(a.id);
                  const type = q?.type ?? "textarea";
                  return (
                    <div key={a.id}>
                      <label className="mb-1 block text-xs text-navy-100/60">
                        {a.label}
                        {q?.required && (
                          <span className="text-red-400"> *</span>
                        )}
                      </label>
                      {type === "select" ? (
                        <select
                          value={a.value}
                          onChange={(e) => setAnswer(a.id, e.target.value)}
                          className="w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-emerald-400/60 focus:outline-none focus:ring-2 focus:ring-emerald-400/40"
                        >
                          <option value="">Selecione…</option>
                          {(q?.options ?? []).map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      ) : type === "text" ? (
                        <input
                          type="text"
                          value={a.value}
                          onChange={(e) => setAnswer(a.id, e.target.value)}
                          placeholder={q?.hint}
                          className="w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-400/60 focus:outline-none focus:ring-2 focus:ring-emerald-400/40"
                        />
                      ) : (
                        <textarea
                          value={a.value}
                          onChange={(e) => setAnswer(a.id, e.target.value)}
                          rows={2}
                          placeholder={q?.hint}
                          className="w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-400/60 focus:outline-none focus:ring-2 focus:ring-emerald-400/40"
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Checklist ao vivo */}
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-navy-100/50">
                Checklist ({items.length})
              </p>
              <p className="text-[11px] text-navy-100/40">
                Cada item pode virar uma tarefa ao encerrar. Adicione uma
                nota/decisão se precisar.
              </p>
              <ul className="space-y-2">
                {items.map((it) => (
                  <li
                    key={it.id}
                    className="rounded-lg border border-white/10 bg-navy-950/40 p-2"
                  >
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => toggleItem(it.id)}
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border ${
                          it.done
                            ? "border-emerald-400 bg-emerald-400/20 text-emerald-300"
                            : "border-white/20"
                        }`}
                        aria-label="Concluir item"
                      >
                        {it.done && <Check className="h-3 w-3" />}
                      </button>
                      <input
                        type="text"
                        value={it.text}
                        onChange={(e) => setItemText(it.id, e.target.value)}
                        className={`flex-1 bg-transparent text-sm text-white focus:outline-none ${
                          it.done ? "text-navy-100/40 line-through" : ""
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => removeItem(it.id)}
                        className="shrink-0 rounded p-1 text-navy-100/40 transition-colors hover:bg-red-500/10 hover:text-red-300"
                        aria-label="Remover item"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <input
                      type="text"
                      value={it.note ?? ""}
                      onChange={(e) => setItemNote(it.id, e.target.value)}
                      placeholder="Nota / decisão (opcional)"
                      className="mt-1.5 w-full rounded border border-white/5 bg-navy-950/60 px-2 py-1 text-xs text-navy-100/70 placeholder:text-navy-100/25 focus:border-white/20 focus:outline-none"
                    />
                  </li>
                ))}
              </ul>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newItem}
                  onChange={(e) => setNewItem(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addItem();
                    }
                  }}
                  placeholder="Novo item do checklist…"
                  className="flex-1 rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-400/60 focus:outline-none focus:ring-2 focus:ring-emerald-400/40"
                />
                <button
                  type="button"
                  onClick={addItem}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-2 text-sm font-medium text-navy-100/70 transition-colors hover:bg-white/5"
                >
                  <Plus className="h-4 w-4" />
                  Add
                </button>
              </div>
            </div>

            {/* Notas livres */}
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-navy-100/50">
                Anotações
              </label>
              <textarea
                value={notes}
                onChange={(e) => changeNotes(e.target.value)}
                rows={3}
                placeholder="Notas gerais da reunião…"
                className="w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-400/60 focus:outline-none focus:ring-2 focus:ring-emerald-400/40"
              />
            </div>
          </div>

          {/* Rodapé */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 px-6 py-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg px-4 py-2 text-sm font-medium text-navy-100/60 transition-colors hover:bg-white/5"
            >
              Minimizar
            </button>
            <div className="flex flex-wrap items-center gap-2">
              {meeting.status === "IN_PROGRESS" && (
                <button
                  type="button"
                  onClick={() => setCancelling(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/20 px-3 py-2 text-sm font-medium text-red-300/70 transition-colors hover:bg-red-500/10 hover:text-red-300"
                >
                  <Ban className="h-4 w-4" />
                  Cancelar reunião
                </button>
              )}
              <button
                type="button"
                onClick={() => setEnding(true)}
                className={`inline-flex items-center gap-2 rounded-lg bg-gradient-to-r ${space.accent.badge} px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]`}
              >
                <StopCircle className="h-4 w-4" />
                Encerrar reunião
              </button>
            </div>
          </div>
        </div>
      </div>

      {ending && (
        <EndMeetingModal
          space={space}
          meetingId={meeting.id}
          meetingTitle={meeting.title}
          anchorTaskId={anchorId}
          items={items}
          onCancel={() => setEnding(false)}
          onEnded={onEnded}
        />
      )}

      {cancelling && (
        <CancelMeetingModal
          meetingId={meeting.id}
          onBack={() => setCancelling(false)}
          onCancelled={handleCancelled}
        />
      )}
    </>
  );
}
