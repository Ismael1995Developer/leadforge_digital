"use client";

/**
 * Filtros GLOBAIS dos relatórios (Fase C3): um período, um colaborador e um
 * projeto valem para todas as abas, e para imprimir, baixar PDF e enviar por
 * e-mail. O servidor revalida tudo (período ≤ 1 ano, escopo da sessão).
 */

import { Users, FolderKanban } from "lucide-react";
import {
  REPORT_PRESET_LABELS,
  reportPresetRange,
  type ReportPeriodPreset,
} from "./periodPresets";

export interface ReportFiltersState {
  preset: ReportPeriodPreset;
  from: string;
  to: string;
  /** "" = todos. */
  userId: string;
  /** "" = todos. */
  projectPlanId: string;
}

export function initialReportFilters(): ReportFiltersState {
  return {
    preset: "mes",
    ...reportPresetRange("mes"),
    userId: "",
    projectPlanId: "",
  };
}

/** Query string dos filtros — datas invertidas seguem assim; o servidor
 *  normaliza. Vazio nunca vira parâmetro. */
export function reportFiltersQuery(
  f: Pick<ReportFiltersState, "from" | "to" | "userId" | "projectPlanId">,
  extra: Record<string, string | undefined> = {},
): string {
  const params = new URLSearchParams({ from: f.from, to: f.to });
  if (f.userId) params.set("userId", f.userId);
  if (f.projectPlanId) params.set("projectPlanId", f.projectPlanId);
  for (const [k, v] of Object.entries(extra)) if (v) params.set(k, v);
  return params.toString();
}

const selectCls =
  "min-w-0 max-w-[14rem] bg-transparent text-xs text-white focus:outline-none";

export function ReportFiltersBar({
  value,
  onChange,
  team,
  projects,
  showUserFilter,
  userHint,
  showProjectFilter,
}: {
  value: ReportFiltersState;
  onChange: (next: ReportFiltersState) => void;
  team: { id: string; name: string }[];
  projects: { id: string; name: string }[];
  showUserFilter: boolean;
  /** Ex.: "Jornada: sempre a sua" para colaborador. */
  userHint?: string;
  showProjectFilter: boolean;
}) {
  const invalid = value.from && value.to && value.from > value.to;

  return (
    <div className="print-hide mb-4 flex flex-col gap-2 rounded-xl border border-white/10 bg-white/[0.03] p-3">
      <div className="flex flex-wrap items-center gap-2">
        <div
          className="flex flex-wrap rounded-lg border border-white/10 p-0.5"
          role="group"
          aria-label="Período"
        >
          {(
            Object.keys(REPORT_PRESET_LABELS) as Exclude<
              ReportPeriodPreset,
              "custom"
            >[]
          ).map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={value.preset === p}
              onClick={() =>
                onChange({ ...value, preset: p, ...reportPresetRange(p) })
              }
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                value.preset === p
                  ? "bg-white/10 text-white"
                  : "text-navy-100/60 hover:text-white"
              }`}
            >
              {REPORT_PRESET_LABELS[p]}
            </button>
          ))}
          <span
            className={`rounded-md px-3 py-1.5 text-xs font-medium ${
              value.preset === "custom"
                ? "bg-white/10 text-white"
                : "text-navy-100/40"
            }`}
          >
            Personalizado
          </span>
        </div>
        <label className="sr-only" htmlFor="report-from">
          Data inicial
        </label>
        <input
          id="report-from"
          type="date"
          value={value.from}
          onChange={(e) =>
            e.target.value &&
            onChange({ ...value, preset: "custom", from: e.target.value })
          }
          className="rounded-lg border border-white/10 bg-navy-950/60 px-2.5 py-1.5 text-xs text-white focus:border-orange-400/60 focus:outline-none"
        />
        <span className="text-navy-100/30">–</span>
        <label className="sr-only" htmlFor="report-to">
          Data final
        </label>
        <input
          id="report-to"
          type="date"
          value={value.to}
          onChange={(e) =>
            e.target.value &&
            onChange({ ...value, preset: "custom", to: e.target.value })
          }
          className="rounded-lg border border-white/10 bg-navy-950/60 px-2.5 py-1.5 text-xs text-white focus:border-orange-400/60 focus:outline-none"
        />

        {showUserFilter && (
          <div className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-navy-950/60 px-3 py-1.5">
            <Users className="h-3.5 w-3.5 shrink-0 text-navy-100/40" />
            <label className="sr-only" htmlFor="report-user">
              Colaborador
            </label>
            <select
              id="report-user"
              value={value.userId}
              onChange={(e) => onChange({ ...value, userId: e.target.value })}
              className={selectCls}
            >
              <option value="" className="bg-navy-950">
                Todos os colaboradores
              </option>
              {team.map((t) => (
                <option key={t.id} value={t.id} className="bg-navy-950">
                  {t.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {showProjectFilter && projects.length > 0 && (
          <div className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-navy-950/60 px-3 py-1.5">
            <FolderKanban className="h-3.5 w-3.5 shrink-0 text-navy-100/40" />
            <label className="sr-only" htmlFor="report-project">
              Projeto
            </label>
            <select
              id="report-project"
              value={value.projectPlanId}
              onChange={(e) =>
                onChange({ ...value, projectPlanId: e.target.value })
              }
              className={selectCls}
            >
              <option value="" className="bg-navy-950">
                Todos os projetos
              </option>
              {projects.map((p) => (
                <option key={p.id} value={p.id} className="bg-navy-950">
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      {(invalid || userHint) && (
        <p className="text-[11px] text-navy-100/50">
          {invalid
            ? "Data inicial depois da final — o relatório usa o intervalo invertido."
            : userHint}
        </p>
      )}
    </div>
  );
}
