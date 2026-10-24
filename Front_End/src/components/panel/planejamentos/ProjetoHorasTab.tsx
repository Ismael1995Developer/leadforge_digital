"use client";

/**
 * Aba Horas — baseline PLANEJADO por etapa separado das OCORRÊNCIAS
 * (chamados). Correções nunca se misturam ao planejado: o único ponto de
 * contato é a reserva do Beta, que É orçamento aprovado da etapa e por isso
 * mostra o consumo dela na linha Beta.
 */

import type { ProjectWorkspaceDetailDTO } from "@backend/lib/planejamentos/workspace";
import {
  stageBaselineMinutes,
  stageExecutedSeconds,
} from "@backend/lib/planejamentos/workspace";
import { fmtDuration } from "@backend/lib/tarefas/time";

/** Etapas sempre listadas no planejado, mesmo zeradas. */
const CORE_STAGES = new Set(["PLANNING", "DEVELOPMENT", "QA", "BETA"]);

function Tabela({
  title,
  rows,
  headers,
}: {
  title: string;
  headers: [string, ...string[]];
  rows: { key: string; cells: [string, ...string[]] }[];
}) {
  return (
    <section
      aria-label={title}
      className="rounded-xl border border-white/10 bg-white/5 p-4"
    >
      <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-navy-100/50">
        {title}
      </h3>
      <div role="table" aria-label={title} className="space-y-1">
        <div
          role="row"
          className="grid grid-cols-[minmax(0,1fr)_repeat(2,6rem)] gap-2 text-[11px] uppercase tracking-wider text-navy-100/40"
        >
          {headers.map((h, i) => (
            <span
              key={h}
              role="columnheader"
              className={i === 0 ? "" : "text-right"}
            >
              {h}
            </span>
          ))}
        </div>
        {rows.map((r) => (
          <div
            key={r.key}
            role="row"
            className="grid grid-cols-[minmax(0,1fr)_repeat(2,6rem)] gap-2 border-t border-white/5 py-1.5 text-sm"
          >
            {r.cells.map((c, i) => (
              <span
                key={i}
                role="cell"
                className={
                  i === 0 ? "text-white" : "text-right text-navy-100/80"
                }
              >
                {c}
              </span>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}

export function ProjetoHorasTab({
  detail,
}: {
  detail: ProjectWorkspaceDetailDTO;
}) {
  const bugs = detail.occurrenceHours.betaBugSeconds;
  const planejado = detail.stages
    .filter((s) => {
      const estimate = stageBaselineMinutes(s);
      const executed = stageExecutedSeconds(s, bugs);
      return CORE_STAGES.has(s.code) || estimate > 0 || executed > 0;
    })
    .map((s) => {
      const estimate = stageBaselineMinutes(s);
      return {
        key: s.id,
        cells: [
          s.label,
          estimate > 0 ? fmtDuration(estimate * 60) : "—",
          fmtDuration(stageExecutedSeconds(s, bugs)),
        ] as [string, string, string],
      };
    });
  if (detail.unstaged.plannedTaskCount > 0) {
    planejado.push({
      key: "sem-etapa",
      cells: [
        "Sem etapa",
        detail.unstaged.plannedTaskEstimatedMinutes > 0
          ? fmtDuration(detail.unstaged.plannedTaskEstimatedMinutes * 60)
          : "—",
        fmtDuration(detail.unstaged.plannedTaskTrackedSeconds),
      ],
    });
  }
  const total = detail.project.hours;
  planejado.push({
    key: "total",
    cells: [
      "Total do projeto",
      fmtDuration(total.estimatedMinutes * 60),
      fmtDuration(total.executedSeconds),
    ],
  });

  const oc = detail.occurrenceHours;

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Tabela
        title="Planejado"
        headers={["Etapa", "Estimado", "Executado"]}
        rows={planejado}
      />
      <Tabela
        title="Ocorrências"
        headers={["Chamados", "Horas", "Qtd."]}
        rows={[
          {
            key: "bugs-beta",
            cells: [
              "Bugs Beta",
              fmtDuration(oc.betaBugSeconds),
              String(detail.project.tickets.betaBugs),
            ],
          },
          {
            key: "melhorias",
            cells: [
              "Melhorias",
              fmtDuration(oc.improvementSeconds),
              String(
                detail.project.tickets.betaImprovements +
                  detail.project.tickets.warrantyImprovements,
              ),
            ],
          },
          {
            key: "garantia",
            cells: [
              "Bugs em garantia",
              fmtDuration(oc.warrantyBugSeconds),
              String(detail.project.tickets.warrantyBugs),
            ],
          },
        ]}
      />
      <p className="text-[11px] text-navy-100/40 lg:col-span-2">
        Ocorrências são horas reais de chamados relacionados e não mudam o
        baseline nem o progresso. O total conta cada lançamento uma vez: os bugs
        do Beta já estão no executado da linha Beta (consumo da reserva) e não
        são somados de novo; melhorias e bugs em garantia ficam fora do total.
      </p>
    </div>
  );
}
