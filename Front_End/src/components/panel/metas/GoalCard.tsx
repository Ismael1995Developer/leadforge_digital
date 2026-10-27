import type { GoalOverviewItem } from "@backend/lib/goals/overview";
import { GoalStatusBadge } from "@frontend/components/panel/configuracoes/metas/GoalStatusBadge";
import {
  formatPercent,
  formatValue,
} from "@frontend/components/panel/configuracoes/metas/goal-format";
import { barPositions, paceText } from "./goal-copy";

function Stat({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] text-navy-100/50">{label}</dt>
      <dd className="truncate text-base font-semibold text-white">{value}</dd>
      {hint && <p className="text-[10px] text-navy-100/40">{hint}</p>}
    </div>
  );
}

/** Barra: preenchida = realizado; traço = onde o ritmo pede estar hoje. */
function ProgressBar({ item }: { item: GoalOverviewItem }) {
  const { filled, expected } = barPositions(item);
  const done = formatPercent(item.percentBps);
  return (
    <div className="mt-3">
      <div
        role="progressbar"
        aria-label={`${item.label}: realizado`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(filled)}
        aria-valuetext={`${done} da meta${
          expected === null
            ? ""
            : `, esperado até hoje ${Math.round(expected)}%`
        }`}
        className="relative h-2 rounded-full bg-white/10"
      >
        <div
          className="h-full rounded-full bg-orange-400"
          style={{ width: `${filled}%` }}
        />
        {expected !== null && (
          <span
            data-testid="goal-pace-marker"
            aria-hidden="true"
            className="absolute -top-1 h-4 w-0.5 -translate-x-1/2 rounded bg-white"
            style={{ left: `${expected}%` }}
          />
        )}
      </div>
      <p className="mt-1 text-[10px] text-navy-100/40">
        {done} realizado
        {expected !== null && ` · esperado até hoje ${Math.round(expected)}%`}
      </p>
    </div>
  );
}

/** Um card de meta do mês: meta, realizado, falta, projeção e ritmo. */
export function GoalCard({ item }: { item: GoalOverviewItem }) {
  const { unit, forecast } = item;
  const pace = paceText(item);
  const week = item.week;
  const forecastValue = forecast.available
    ? formatValue(unit, forecast.value)
    : "—";
  const forecastHint =
    !forecast.available && forecast.reason === "TOO_EARLY"
      ? "ainda sem base para projetar"
      : undefined;

  return (
    <article
      aria-label={`Meta de ${item.label}`}
      className="min-w-0 rounded-2xl border border-white/10 bg-white/5 p-4"
    >
      <header className="flex items-start justify-between gap-2">
        <h3 className="text-sm font-semibold text-white">{item.label}</h3>
        <GoalStatusBadge status={item.status} />
      </header>

      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2">
        <Stat
          label="Meta necessária"
          value={formatValue(unit, item.requiredTarget)}
        />
        <Stat label="Realizado" value={formatValue(unit, item.realized)} />
        <Stat label="Falta" value={formatValue(unit, item.remaining)} />
        <Stat label="Projeção" value={forecastValue} hint={forecastHint} />
      </dl>

      {item.originalTarget !== item.requiredTarget && (
        <p className="mt-2 text-[11px] text-navy-100/50">
          Meta original: {formatValue(unit, item.originalTarget)} · Necessária
          para a anual: {formatValue(unit, item.requiredTarget)}
        </p>
      )}

      <ProgressBar item={item} />

      {pace && (
        <p className="mt-3 text-sm font-medium text-orange-200">{pace}</p>
      )}

      {week && week.state === "OPEN" && (
        <div className="mt-3 border-t border-white/10 pt-2">
          <p className="text-[11px] font-medium text-navy-100/60">
            Esta semana
          </p>
          <dl className="mt-1 grid grid-cols-3 gap-2 text-xs">
            <Stat label="Meta" value={formatValue(unit, week.target)} />
            <Stat label="Realizado" value={formatValue(unit, week.realized)} />
            <Stat label="Falta" value={formatValue(unit, week.remaining)} />
          </dl>
        </div>
      )}
    </article>
  );
}
