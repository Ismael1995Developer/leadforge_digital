"use client";

import { useId, useMemo, useState } from "react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  aggregateGoalPeriod,
  type GoalPeriodKind,
} from "@backend/lib/goals/period";
import type { GoalYearViewDTO } from "@backend/lib/goals/year";
import {
  formatAxisValue,
  formatPercent,
  formatValue,
  MONTH_LABELS,
} from "@frontend/components/panel/configuracoes/metas/goal-format";
import type { GoalUnit } from "@backend/lib/goals/metrics-meta";

/**
 * Visão anual / trimestral / quadrimestral (GOALS.7): agrega os 12 meses
 * já calculados. Meses INACTIVE = fora da operação, não “meta perdida”.
 */
export function GoalYearChart({ view }: { view: GoalYearViewDTO }) {
  const ids = useId();
  const unit = view.unit as GoalUnit;
  const [kind, setKind] = useState<GoalPeriodKind>("year");
  const [index, setIndex] = useState(1);

  const maxIndex = kind === "year" ? 1 : kind === "quarter" ? 4 : 3;

  const period = useMemo(() => {
    const safeIndex = Math.min(Math.max(1, index), maxIndex);
    return aggregateGoalPeriod(view, kind, safeIndex);
  }, [view, kind, index, maxIndex]);

  // Acumulado dentro do recorte (não o cumulativo anual completo).
  let runningOriginal = 0;
  let runningRealized = 0;
  const data = period.months.map((m) => {
    runningOriginal += m.originalTarget;
    const skipRealized = m.source === "FUTURE" || m.source === "INACTIVE";
    if (!skipRealized) runningRealized += m.realized;
    return {
      name: MONTH_LABELS[m.month - 1],
      meta: runningOriginal,
      realizado: skipRealized ? null : runningRealized,
    };
  });

  const onKindChange = (next: GoalPeriodKind) => {
    setKind(next);
    setIndex(1);
  };

  return (
    <section aria-labelledby={`${ids}-title`} className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h3 id={`${ids}-title`} className="text-sm font-semibold text-white">
            {period.window.label}
          </h3>
          <p className="text-xs text-navy-100/50">
            Meta {formatValue(unit, period.originalTarget)} · realizado{" "}
            {formatValue(unit, period.realized)} (
            {formatPercent(period.percentBps)})
            {kind === "year" && (
              <>
                {" "}
                · falta {formatValue(unit, view.annual.remaining)}
                {view.annual.requiredAverageRemaining != null &&
                  view.annual.remainingMonths > 0 &&
                  ` · média necessária ${formatValue(unit, view.annual.requiredAverageRemaining)}/mês (${view.annual.remainingMonths} restantes)`}
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <label
              htmlFor={`${ids}-period`}
              className="mb-1 block text-[11px] text-navy-100/50"
            >
              Período
            </label>
            <select
              id={`${ids}-period`}
              value={kind}
              onChange={(e) => onKindChange(e.target.value as GoalPeriodKind)}
              className="rounded-lg border border-white/10 bg-navy-900 px-2 py-1.5 text-xs text-white focus:border-emerald-500/50 focus:outline-none"
            >
              <option value="year">Anual</option>
              <option value="quarter">Trimestral</option>
              <option value="quadrimester">Quadrimestral</option>
            </select>
          </div>
          {kind !== "year" && (
            <div>
              <label
                htmlFor={`${ids}-index`}
                className="mb-1 block text-[11px] text-navy-100/50"
              >
                Recorte
              </label>
              <select
                id={`${ids}-index`}
                value={Math.min(index, maxIndex)}
                onChange={(e) => setIndex(Number(e.target.value))}
                className="rounded-lg border border-white/10 bg-navy-900 px-2 py-1.5 text-xs text-white focus:border-emerald-500/50 focus:outline-none"
              >
                {Array.from({ length: maxIndex }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>
                    {kind === "quarter"
                      ? `${n}º trimestre`
                      : `${n}º quadrimestre`}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>
      <div className="h-56 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart
            data={data}
            margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
          >
            <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
            <XAxis
              dataKey="name"
              tick={{ fill: "rgba(226,232,240,0.45)", fontSize: 11 }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              tick={{ fill: "rgba(226,232,240,0.45)", fontSize: 11 }}
              axisLine={false}
              tickLine={false}
              width={72}
              tickFormatter={(v) => formatAxisValue(unit, Number(v))}
            />
            <Tooltip
              contentStyle={{
                background: "#0f172a",
                border: "1px solid rgba(255,255,255,0.1)",
                borderRadius: 8,
                fontSize: 12,
              }}
              formatter={(value) =>
                typeof value === "number"
                  ? formatValue(unit, value)
                  : String(value ?? "")
              }
            />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            <Line
              type="monotone"
              dataKey="meta"
              name="Meta acumulada"
              stroke="#fb923c"
              strokeWidth={2}
              dot={false}
            />
            <Line
              type="monotone"
              dataKey="realizado"
              name="Realizado acumulado"
              stroke="#38bdf8"
              strokeWidth={2}
              connectNulls={false}
              dot={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <ul className="grid grid-cols-2 gap-2 text-[11px] text-navy-100/55 sm:grid-cols-4 md:grid-cols-6">
        {period.months.map((m) => (
          <li key={m.month} className="rounded-lg bg-white/[0.03] px-2 py-1.5">
            <span className="block text-navy-100/40">
              {MONTH_LABELS[m.month - 1]}
              {m.source === "SNAPSHOT" && " · fechado"}
              {m.source === "LIVE" && " · ao vivo"}
              {m.source === "INACTIVE" && " · fora da operação"}
            </span>
            <span className="text-white">
              {m.source === "FUTURE" || m.source === "INACTIVE"
                ? formatValue(unit, m.originalTarget)
                : formatValue(unit, m.realized)}
            </span>
            {m.liveRealized != null && m.liveRealized !== m.realized && (
              <span className="block text-amber-200/80">
                ao vivo {formatValue(unit, m.liveRealized)}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
