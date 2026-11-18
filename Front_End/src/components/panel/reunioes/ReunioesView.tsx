"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Presentation,
  Play,
  SlidersHorizontal,
  Radio,
  CheckCircle2,
  Clock,
  Trash2,
} from "lucide-react";
import { fmtDuration } from "@backend/lib/tarefas/time";
import { StartMeetingModal } from "./StartMeetingModal";
import { MeetingRoomModal } from "./MeetingRoomModal";
import { TemplateManager } from "./TemplateManager";
import type {
  MeetingDTO,
  MeetingTemplateDTO,
} from "@backend/lib/reunioes/types";
import { PanelPage } from "@frontend/components/panel/PanelPage";
import type { SpaceConfig } from "@backend/lib/spaces/config";
import { PanelSkeleton } from "@frontend/components/panel/shared/PanelSkeleton";
import { optimisticAction } from "@frontend/components/panel/shared/optimistic";

function fmtDateTime(iso: string): string {
  return new Date(iso).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Aba Reuniões: lista as reuniões (em andamento + encerradas), inicia novas e
 * gerencia templates. A reunião roda numa sala (popup) cronometrada, e ao
 * encerrar os itens do checklist viram tarefas.
 */
export function ReunioesView({
  space,
  autoStart = false,
}: {
  space: SpaceConfig;
  autoStart?: boolean;
}) {
  const [meetings, setMeetings] = useState<MeetingDTO[]>([]);
  const [templates, setTemplates] = useState<MeetingTemplateDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const firstLoad = useRef(true);

  const [showStart, setShowStart] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);
  const [activeMeeting, setActiveMeeting] = useState<MeetingDTO | null>(null);

  const autoStartDone = useRef(false);

  const fetchMeetings = useCallback(async () => {
    if (firstLoad.current) {
      setLoading(true);
      firstLoad.current = false;
    }
    try {
      const res = await fetch("/api/painel/reunioes");
      if (res.ok) {
        const j = await res.json();
        setMeetings(j.meetings ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchTemplates = useCallback(async () => {
    const res = await fetch("/api/painel/reunioes/templates");
    if (res.ok) {
      const j = await res.json();
      setTemplates(j.templates ?? []);
    }
  }, []);

  useEffect(() => {
    fetchMeetings();
    fetchTemplates();
  }, [fetchMeetings, fetchTemplates]);

  // Abre o modal de início automaticamente quando vem do botão das Tarefas.
  useEffect(() => {
    if (autoStart && !autoStartDone.current && templates.length > 0) {
      autoStartDone.current = true;
      setShowStart(true);
    }
  }, [autoStart, templates]);

  const openMeeting = async (id: string) => {
    const res = await fetch(`/api/painel/reunioes/${id}`);
    if (res.ok) {
      const j = await res.json();
      setActiveMeeting(j.meeting as MeetingDTO);
    }
  };

  const onStarted = async (meetingId: string) => {
    setShowStart(false);
    await fetchMeetings();
    await openMeeting(meetingId);
  };

  const onEnded = async () => {
    setActiveMeeting(null);
    await fetchMeetings();
  };

  // Feature-045.6: some na hora; volta com aviso se o servidor recusar.
  const removeMeeting = async (id: string) => {
    if (!confirm("Remover esta reunião do histórico?")) return;
    const before = meetings;
    await optimisticAction({
      apply: () => setMeetings((prev) => prev.filter((m) => m.id !== id)),
      rollback: () => setMeetings(before),
      request: () => fetch(`/api/painel/reunioes/${id}`, { method: "DELETE" }),
      errorMessage: "Não foi possível remover a reunião.",
    });
  };

  const templateFor = (m: MeetingDTO) =>
    templates.find((t) => t.ref === m.templateRef);

  // Cliente/Negócio (PR10) — labels já vêm resolvidos em lote no DTO
  // (`listMeetings`), zero fetch individual por reunião aqui.
  const contextLabel = (m: MeetingDTO): string | null => {
    const parts = [
      m.clientName ? `Cliente: ${m.clientName}` : null,
      m.dealTitle ? `Negócio: ${m.dealTitle}` : null,
    ].filter((p): p is string => Boolean(p));
    return parts.length > 0 ? parts.join(" · ") : null;
  };

  const inProgress = meetings.filter((m) => m.status === "IN_PROGRESS");
  const ended = meetings.filter((m) => m.status !== "IN_PROGRESS");

  return (
    <PanelPage>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Presentation className={`h-6 w-6 ${space.accent.text}`} />
          <div>
            <h1 className="text-2xl font-bold text-white">Reuniões</h1>
            <p className="text-xs text-navy-100/50">
              Conduza a reunião cronometrada e transforme o checklist em
              tarefas.
            </p>
          </div>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setShowTemplates(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-2 text-sm font-medium text-navy-100/70 transition-colors hover:bg-white/5"
          >
            <SlidersHorizontal className="h-4 w-4" />
            Templates
          </button>
          <button
            type="button"
            onClick={() => setShowStart(true)}
            className={`inline-flex items-center gap-2 rounded-lg bg-gradient-to-r ${space.accent.badge} px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]`}
          >
            <Play className="h-4 w-4" />
            Iniciar reunião
          </button>
        </div>
      </div>

      {loading ? (
        <PanelSkeleton variant="list" label="Carregando reuniões" />
      ) : (
        <div className="space-y-6">
          {/* Em andamento */}
          {inProgress.length > 0 && (
            <div>
              <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-emerald-300">
                <Radio className="h-3.5 w-3.5" /> Em andamento
              </p>
              <ul className="space-y-2">
                {inProgress.map((m) => (
                  <li
                    key={m.id}
                    className="flex items-center gap-3 rounded-xl border border-emerald-400/30 bg-emerald-400/5 p-3"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-white">
                        {m.title}
                      </p>
                      <p className="text-[11px] text-navy-100/50">
                        Iniciada {fmtDateTime(m.startedAt)} · {m.items.length}{" "}
                        item(ns)
                      </p>
                      {contextLabel(m) && (
                        <p className="mt-0.5 truncate text-[11px] text-navy-100/40">
                          {contextLabel(m)}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => openMeeting(m.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-navy-950 transition-colors hover:bg-emerald-400"
                    >
                      <Play className="h-3.5 w-3.5" />
                      Continuar
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Encerradas */}
          <div>
            <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-navy-100/40">
              <CheckCircle2 className="h-3.5 w-3.5" /> Encerradas
            </p>
            {ended.length === 0 ? (
              <div className="rounded-xl border border-white/10 p-12 text-center">
                <Presentation className="mx-auto mb-3 h-10 w-10 text-navy-100/20" />
                <p className="text-sm text-navy-100/50">
                  Nenhuma reunião encerrada ainda.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-white/5 overflow-hidden rounded-xl border border-white/10">
                {ended.map((m) => (
                  <li
                    key={m.id}
                    className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-white/5"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="flex min-w-0 items-center gap-2 text-sm font-medium text-white">
                        <span className="min-w-0 truncate">{m.title}</span>
                        {m.status === "CANCELLED" && (
                          <span className="shrink-0 rounded-full bg-red-500/15 px-2 py-0.5 text-[10px] font-semibold text-red-300">
                            Cancelada
                          </span>
                        )}
                      </p>
                      <p className="flex flex-wrap items-center gap-x-2 text-[11px] text-navy-100/40">
                        <span>{fmtDateTime(m.startedAt)}</span>
                        <span>·</span>
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3 w-3" />
                          {fmtDuration(m.durationSeconds)}
                        </span>
                        <span>·</span>
                        <span>{m.items.length} item(ns)</span>
                        {contextLabel(m) && (
                          <>
                            <span>·</span>
                            <span className="truncate">{contextLabel(m)}</span>
                          </>
                        )}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeMeeting(m.id)}
                      className="shrink-0 rounded-lg p-1.5 text-navy-100/40 transition-colors hover:bg-red-500/10 hover:text-red-300"
                      aria-label="Remover"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {showStart && (
        <StartMeetingModal
          space={space}
          templates={templates}
          onCancel={() => setShowStart(false)}
          onStarted={onStarted}
        />
      )}

      {activeMeeting && (
        <MeetingRoomModal
          space={space}
          meeting={activeMeeting}
          template={templateFor(activeMeeting)}
          onClose={() => setActiveMeeting(null)}
          onEnded={onEnded}
        />
      )}

      {showTemplates && (
        <TemplateManager
          space={space}
          templates={templates}
          onClose={() => setShowTemplates(false)}
          onChanged={fetchTemplates}
        />
      )}
    </PanelPage>
  );
}
