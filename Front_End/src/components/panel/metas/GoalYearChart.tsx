"use client";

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
import type { GoalYearViewDTO } from "@backend/lib/goals/year";
import {
  formatPercent,
  formatValue,
  MONTH_LABELS,
} from "@frontend/components/panel/configuracoes/metas/goal-format";
import type { GoalUnit } from "@backend/lib/goals/metrics-meta";

/**
 * Visão anual (GOALS.7): acumulado da meta original × realizado. Meses
 * fechados usam snapshot; o corrente, live; futuros, só a meta.
 */
export function GoalYearChart({ view }: { view: GoalYearViewDTO }) {
  const unit = view.unit as GoalUnit;
  const data = view.months.map((m) => ({
    name: MONTH_LABELS[m.month - 1],
    meta: m.cumulativeOriginal,
    realizado: m.source === "FUTURE" ? null : m.cumulativeRealized,
  }));

  return (
    <section aria-labelledby="goal-year-title" className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h3 id="goal-year-title" className="text-sm font-semibold text-white">
            Visão anual · {view.year}
          </h3>
          <p className="text-xs text-navy-100/50">
            Meta {formatValue(unit, view.annual.annualTarget)} · realizado{" "}
            {formatValue(unit, view.annual.realizedYearToDate)} (
            {formatPercent(view.annual.percentBps)}) · falta{" "}
            {formatValue(unit, view.annual.remaining)}
            {view.annual.requiredAverageRemaining != null &&
              view.annual.remainingMonths > 0 &&
              ` · média necessária ${formatValue(unit, view.annual.requiredAverageRemaining)}/mês (${view.annual.remainingMonths} restantes)`}
          </p>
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
              width={48}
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
        {view.months.map((m) => (
          <li key={m.month} className="rounded-lg bg-white/[0.03] px-2 py-1.5">
            <span className="block text-navy-100/40">
              {MONTH_LABELS[m.month - 1]}
              {m.source === "SNAPSHOT" && " · fechado"}
              {m.source === "LIVE" && " · ao vivo"}
            </span>
            <span className="text-white">
              {m.source === "FUTURE"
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
