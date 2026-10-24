"use client";

/**
 * Histórico simples de transições de etapa (C2.2), na Visão Geral: data,
 * de → para, quem e o motivo do retorno. Vem da trilha gravada no servidor.
 */

import { History } from "lucide-react";
import type { ProjectPlanStageCode } from "@prisma/client";
import { PROJECT_PLAN_STAGE_TEMPLATE } from "@backend/lib/planejamentos/stages";
import type {
  ProjectStageTransitionRowDTO,
  StageWorkloadDTO,
} from "@backend/lib/planejamentos/workspace";

function fmtDayMonth(iso: string): string {
  return new Date(iso).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
  });
}

export function StageHistory({
  transitions,
  stages,
}: {
  transitions: ProjectStageTransitionRowDTO[];
  stages: StageWorkloadDTO[];
}) {
  const labelOf = (code: ProjectPlanStageCode | null, fallback: string) =>
    code
      ? (stages.find((s) => s.code === code)?.label ??
        PROJECT_PLAN_STAGE_TEMPLATE.find((t) => t.code === code)?.label ??
        code)
      : fallback;

  return (
    <section
      aria-label="Histórico de etapas"
      className="rounded-xl border border-white/10 bg-white/5 p-4"
    >
      <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
        <History className="h-4 w-4 text-sky-300" aria-hidden />
        Histórico de etapas
      </h2>
      {transitions.length === 0 ? (
        <p className="text-xs text-navy-100/40">
          Nenhuma mudança de etapa registrada ainda.
        </p>
      ) : (
        <ol className="space-y-2">
          {transitions.map((t) => (
            <li
              key={t.id}
              className="grid grid-cols-[3.5rem_1fr] gap-2 border-l-2 border-white/10 pl-3 text-sm"
            >
              <span className="text-xs text-navy-100/50">
                {fmtDayMonth(t.createdAt)}
              </span>
              <div className="min-w-0">
                <p
                  className={
                    t.kind === "BACKWARD"
                      ? "text-amber-100"
                      : t.kind === "CANCEL"
                        ? "text-red-200"
                        : t.kind === "REACTIVATE"
                          ? "text-emerald-200"
                          : "text-white"
                  }
                >
                  {t.kind === "INITIALIZE"
                    ? `Etapas inicializadas (${labelOf(t.toCode, "Backlog")})`
                    : t.kind === "CANCEL"
                      ? `Projeto cancelado (em ${labelOf(t.fromCode, "projeto sem etapas")})`
                      : t.kind === "REACTIVATE"
                        ? `Projeto reativado (${labelOf(t.toCode, "projeto sem etapas")})`
                        : `${labelOf(t.fromCode, "Concluído")} → ${labelOf(t.toCode, "Concluído")}`}
                </p>
                {t.reason && (
                  <p className="text-xs text-navy-100/70">Motivo: {t.reason}</p>
                )}
                {t.actorName && (
                  <p className="text-xs text-navy-100/40">{t.actorName}</p>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
