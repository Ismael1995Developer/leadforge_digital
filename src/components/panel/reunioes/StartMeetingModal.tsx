"use client";

import { useState } from "react";
import { Loader2, Play } from "lucide-react";
import { Modal } from "@/components/panel/Modal";
import type { MeetingTemplateDTO } from "@/lib/reunioes/types";
import type { SpaceConfig } from "@/lib/spaces/config";

/**
 * Passo 1: escolher o template e dar um título → inicia a reunião.
 * Ao iniciar, o cronômetro da reunião começa e pausa os demais (na sala).
 */
export function StartMeetingModal({
  space,
  templates,
  onCancel,
  onStarted,
}: {
  space: SpaceConfig;
  templates: MeetingTemplateDTO[];
  onCancel: () => void;
  onStarted: (meetingId: string) => void;
}) {
  const [templateRef, setTemplateRef] = useState(templates[0]?.ref ?? "");
  const [title, setTitle] = useState("");
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selected = templates.find((t) => t.ref === templateRef);

  const start = async () => {
    if (title.trim().length < 2) {
      setError("Dê um título para a reunião.");
      return;
    }
    setStarting(true);
    setError(null);
    try {
      const res = await fetch("/api/painel/reunioes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ templateRef, title: title.trim() }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        setError(j.error ?? "Não foi possível iniciar a reunião.");
        return;
      }
      const j = await res.json();
      onStarted(j.meeting.id);
    } finally {
      setStarting(false);
    }
  };

  return (
    <Modal title="Iniciar reunião" onClose={onCancel}>
      <div className="space-y-5">
        <div>
          <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-navy-100/50">
            Título
          </label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            autoFocus
            placeholder="Ex.: Alinhamento semanal, Kickoff Cliente X…"
            className="w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-400/60 focus:outline-none focus:ring-2 focus:ring-emerald-400/40"
          />
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-navy-100/50">
            Modelo de reunião
          </label>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {templates.map((t) => {
              const active = t.ref === templateRef;
              return (
                <button
                  type="button"
                  key={t.ref}
                  onClick={() => setTemplateRef(t.ref)}
                  className={`rounded-xl border p-3 text-left transition-colors ${
                    active
                      ? "border-emerald-400/70 bg-emerald-400/10"
                      : "border-white/10 hover:border-white/20"
                  }`}
                >
                  <p className="text-sm font-semibold text-white">
                    {t.name}
                    {t.builtin && (
                      <span className="ml-2 rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-medium uppercase text-navy-100/50">
                        pronto
                      </span>
                    )}
                  </p>
                  {t.description && (
                    <p className="mt-0.5 text-xs text-navy-100/50">
                      {t.description}
                    </p>
                  )}
                  <p className="mt-1.5 text-[11px] text-navy-100/40">
                    {t.questions.length} pergunta(s) · {t.defaultItems.length}{" "}
                    item(ns) no checklist
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {selected && selected.defaultItems.length > 0 && (
          <div className="rounded-lg border border-white/5 bg-white/[.02] p-3">
            <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-navy-100/40">
              Checklist inicial
            </p>
            <ul className="space-y-0.5 text-xs text-navy-100/60">
              {selected.defaultItems.map((it, i) => (
                <li key={i}>• {it.text}</li>
              ))}
            </ul>
          </div>
        )}

        {error && <p className="text-sm text-red-400">{error}</p>}

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg px-4 py-2 text-sm font-medium text-navy-100/60 transition-colors hover:bg-white/5"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={start}
            disabled={starting}
            className={`inline-flex items-center gap-2 rounded-lg bg-gradient-to-r ${space.accent.badge} px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-60`}
          >
            {starting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Play className="h-4 w-4" />
            )}
            Iniciar reunião
          </button>
        </div>
      </div>
    </Modal>
  );
}
