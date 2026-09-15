"use client";

/**
 * Timeline das 7 etapas do projeto.
 *
 * O status de cada etapa aparece em ÍCONE + TEXTO (nunca só cor). A ação
 * "Avançar etapa" só envia qual etapa o usuário viu como atual; ordem,
 * estado e o início da garantia são decididos no servidor
 * (`completeProjectPlanStage`). Se outra pessoa já avançou, o servidor
 * recusa e a mensagem dele é exibida.
 */

import { useState } from "react";
import { Check, Circle, CircleDot, Loader2, MinusCircle } from "lucide-react";
import type { ProjectPlanStageStatus } from "@prisma/client";
import {
  stageBaselineMinutes,
  stageExecutedSeconds,
  type StageWorkloadDTO,
} from "@/lib/planejamentos/workspace";
import { fmtDuration } from "@/lib/tarefas/time";
import { STAGE_STATUS_LABELS, fmtInstantDate } from "./labels";

function StageIcon({
  status,
  current,
}: {
  status: ProjectPlanStageStatus;
  current: boolean;
}) {
  const cls = "h-5 w-5 shrink-0";
  if (status === "DONE")
    return <Check className={`${cls} text-emerald-300`} aria-hidden />;
  if (status === "SKIPPED")
    return <MinusCircle className={`${cls} text-navy-100/40`} aria-hidden />;
  if (current)
    return <CircleDot className={`${cls} text-sky-300`} aria-hidden />;
  return <Circle className={`${cls} text-navy-100/30`} aria-hidden />;
}

export function EtapasTimeline({
  stages,
  currentStageCode,
  betaBugTrackedSeconds,
  canAdvance,
  onAdvance,
}: {
  stages: StageWorkloadDTO[];
  currentStageCode: string | null;
  betaBugTrackedSeconds: number;
  /** Admin e projeto ainda não concluído. */
  canAdvance: boolean;
  /** Resolve com a mensagem de erro do servidor, ou `null` em sucesso. */
  onAdvance: (stageCode: string) => Promise<string | null>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [advancing, setAdvancing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const current = stages.find((s) => s.code === currentStageCode);
  const currentIsOpen =
    current && current.status !== "DONE" && current.status !== "SKIPPED";
  const next = current
    ? stages
        .slice(stages.indexOf(current) + 1)
        .find((s) => s.status !== "DONE" && s.status !== "SKIPPED")
    : undefined;

  async function confirmAdvance() {
    if (!current) return;
    setAdvancing(true);
    setError(null);
    const message = await onAdvance(current.code);
    setAdvancing(false);
    setConfirming(false);
    if (message) setError(message);
  }

  return (
    <section className="space-y-4">
      <ol className="flex flex-col gap-3 md:flex-row md:gap-2 md:overflow-x-auto md:pb-2">
        {stages.map((s) => {
          const isCurrent =
            s.code === currentStageCode && Boolean(currentIsOpen);
          const estimate = stageBaselineMinutes(s);
          const executed = stageExecutedSeconds(s, betaBugTrackedSeconds);
          return (
            <li
              key={s.id}
              aria-current={isCurrent ? "step" : undefined}
              className={`flex gap-3 rounded-xl border p-3 md:min-w-[190px] md:flex-1 md:flex-col md:gap-2 ${
                isCurrent
                  ? "border-sky-400/40 bg-sky-400/5"
                  : "border-white/10 bg-white/5"
              }`}
            >
              <div className="flex items-center gap-2">
                <StageIcon status={s.status} current={isCurrent} />
                <span className="text-sm font-semibold text-white">
                  {s.label}
                </span>
              </div>
              <dl className="grid flex-1 grid-cols-2 gap-x-3 gap-y-1 text-xs md:grid-cols-1">
                <div className="flex justify-between gap-2">
                  <dt className="text-navy-100/50">Status</dt>
                  <dd className="text-white">
                    {isCurrent ? "Atual · " : ""}
                    {STAGE_STATUS_LABELS[s.status]}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-navy-100/50">Estimado</dt>
                  <dd className="text-white">
                    {estimate > 0 ? fmtDuration(estimate * 60) : "—"}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-navy-100/50">Executado</dt>
                  <dd className="text-white">{fmtDuration(executed)}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-navy-100/50">Tarefas</dt>
                  <dd className="text-white">
                    {s.doneTaskCount} / {s.plannedTaskCount}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-navy-100/50">Início</dt>
                  <dd className="text-white">{fmtInstantDate(s.startedAt)}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-navy-100/50">Final</dt>
                  <dd className="text-white">
                    {fmtInstantDate(s.completedAt)}
                  </dd>
                </div>
              </dl>
            </li>
          );
        })}
      </ol>

      {canAdvance && current && currentIsOpen && (
        <div className="rounded-xl border border-white/10 bg-white/5 p-4">
          {!confirming ? (
            <button
              type="button"
              onClick={() => setConfirming(true)}
              className="rounded-lg bg-sky-500/90 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-500"
            >
              Avançar etapa
            </button>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-navy-100/80">
                Concluir <strong className="text-white">{current.label}</strong>
                {next ? (
                  <>
                    {" "}
                    e iniciar{" "}
                    <strong className="text-white">{next.label}</strong>
                  </>
                ) : (
                  " (última etapa)"
                )}
                ?
                {current.code === "BETA" &&
                  " Concluir o Beta inicia a garantia do projeto."}
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={confirmAdvance}
                  disabled={advancing}
                  className="inline-flex items-center gap-2 rounded-lg bg-sky-500/90 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
                >
                  {advancing && <Loader2 className="h-4 w-4 animate-spin" />}
                  Confirmar
                </button>
                <button
                  type="button"
                  onClick={() => setConfirming(false)}
                  disabled={advancing}
                  className="rounded-lg border border-white/10 px-4 py-2 text-sm text-navy-100/70 hover:bg-white/5"
                >
                  Cancelar
                </button>
              </div>
            </div>
          )}
          {error && (
            <p role="alert" className="mt-3 text-sm text-red-300">
              {error}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
