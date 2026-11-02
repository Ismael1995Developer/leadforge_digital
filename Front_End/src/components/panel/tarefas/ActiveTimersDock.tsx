"use client";

import { useState } from "react";
import {
  Timer,
  Square,
  ChevronDown,
  ChevronUp,
  StopCircle,
} from "lucide-react";
import { useTaskTimer } from "@backend/lib/tarefas/timer-context";
import { fmtClock } from "@backend/lib/tarefas/time";
import { SPACE_OPTIONS, type SpaceId } from "@backend/lib/spaces/config";
import { EXECUTOR_META } from "./executors";

const SPACE_NAME = new Map(SPACE_OPTIONS.map((o) => [o.id, o.name]));

/**
 * Dock flutuante com TODOS os cronômetros do espaço — seu HUMAN, de colegas
 * e IA/sistema — mais os seus que seguem rodando em outro espaço (marcados
 * com o nome dele). HUMAN de terceiros só aparece (sem Stop); AI/SYSTEM você
 * pode encerrar. "Parar os meus" só afeta o que `canStop` permite.
 */
export function ActiveTimersDock({ activeSpace }: { activeSpace: SpaceId }) {
  const { timers, stop, stopAll, offReason } = useTaskTimer();
  const [open, setOpen] = useState(true);

  if (timers.length === 0) return null;

  return (
    <div className="print-hide fixed bottom-4 right-4 z-40 w-72 max-w-[calc(100vw-2rem)]">
      <div className="overflow-hidden rounded-2xl border border-white/10 bg-navy-900/95 shadow-2xl backdrop-blur">
        {/* Cabeçalho */}
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex w-full items-center gap-2 border-b border-white/10 px-3 py-2 text-left"
        >
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400/70" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
          </span>
          <Timer className="h-4 w-4 text-emerald-300" />
          <span className="text-sm font-semibold text-white">
            {timers.length}{" "}
            {timers.length === 1 ? "timer ativo" : "timers ativos"}
          </span>
          {open ? (
            <ChevronDown className="ml-auto h-4 w-4 text-navy-100/40" />
          ) : (
            <ChevronUp className="ml-auto h-4 w-4 text-navy-100/40" />
          )}
        </button>

        {open && (
          <>
            {offReason && (
              <p className="border-b border-amber-400/20 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-300">
                {offReason} — fora do expediente
              </p>
            )}
            <ul className="max-h-72 divide-y divide-white/5 overflow-y-auto">
              {timers.map((t) => {
                const m = EXECUTOR_META[t.executor];
                const Icon = m.icon;
                return (
                  <li
                    key={t.taskId}
                    className="flex items-center gap-2 px-3 py-2"
                  >
                    <span
                      className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md ${m.chip}`}
                      title={m.label}
                    >
                      <Icon className="h-3.5 w-3.5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium text-white">
                        {t.title}
                      </p>
                      <p className="truncate text-[10px] text-navy-100/50">
                        {t.userName}
                        {t.executor !== "HUMAN" ? ` · ${m.label}` : ""}
                        {t.space !== activeSpace
                          ? ` · em ${SPACE_NAME.get(t.space) ?? t.space}`
                          : ""}
                      </p>
                      <p className="font-mono text-[11px] tabular-nums text-emerald-300">
                        {fmtClock(t.seconds)}
                      </p>
                    </div>
                    {t.canStop ? (
                      <button
                        type="button"
                        onClick={() => void stop(t.taskId)}
                        className="shrink-0 rounded-md p-1.5 text-navy-100/50 transition-colors hover:bg-red-500/10 hover:text-red-300"
                        title="Parar e salvar"
                        aria-label="Parar cronômetro"
                      >
                        <Square className="h-3.5 w-3.5" />
                      </button>
                    ) : (
                      <span
                        className="shrink-0 px-1 text-[10px] text-navy-100/35"
                        title="Cronômetro de outro colaborador"
                      >
                        outro
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>

            {timers.filter((t) => t.canStop).length > 1 && (
              <button
                type="button"
                onClick={() => void stopAll()}
                className="flex w-full items-center justify-center gap-1.5 border-t border-white/10 px-3 py-2 text-xs font-medium text-navy-100/60 transition-colors hover:bg-white/5 hover:text-white"
              >
                <StopCircle className="h-3.5 w-3.5" />
                Parar os meus
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
