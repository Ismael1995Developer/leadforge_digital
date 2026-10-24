"use client";

/**
 * Timeline das 7 etapas do projeto.
 *
 * O status de cada etapa aparece em ÍCONE + TEXTO (nunca só cor). Desde a
 * C2.2 a timeline só EXIBE: avançar/voltar ficam no controle de etapa do
 * topo do detalhe (`StageControl`), um único lugar para a ação.
 */

import { Check, Circle, CircleDot, MinusCircle } from "lucide-react";
import type { ProjectPlanStageStatus } from "@prisma/client";
import {
  stageBaselineMinutes,
  stageExecutedSeconds,
  type StageWorkloadDTO,
} from "@backend/lib/planejamentos/workspace";
import { fmtDuration } from "@backend/lib/tarefas/time";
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
}: {
  stages: StageWorkloadDTO[];
  currentStageCode: string | null;
  betaBugTrackedSeconds: number;
}) {
  const current = stages.find((s) => s.code === currentStageCode);
  const currentIsOpen =
    current && current.status !== "DONE" && current.status !== "SKIPPED";

  if (stages.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-white/10 p-6 text-center text-sm text-navy-100/50">
        Este projeto ainda não tem etapas. Use “Inicializar etapas padrão” no
        topo da página.
      </p>
    );
  }

  return (
    <section className="space-y-4">
      <p className="text-xs text-navy-100/50">
        Avançar e voltar etapa ficam no topo da página.
      </p>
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
                  <dt className="text-navy-100/50">Obrigatórias</dt>
                  <dd className="text-white">
                    {s.requiredTaskCount === 0
                      ? "—"
                      : `${s.requiredDoneCount} / ${s.requiredTaskCount}`}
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
    </section>
  );
}
