import {
  planningEstimateRows,
  PLANNING_ESTIMATE_NOTICE,
  type PlanningEstimate,
} from "@/lib/planejamentos/planning-finance";

/** Resumo da estimativa congelada — só exibe, nunca recalcula. */
export function PlanningEstimateSummary({
  estimate,
}: {
  estimate: PlanningEstimate;
}) {
  return (
    <section className="mt-6 rounded-lg border border-slate-200 bg-slate-50 p-4">
      <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
        Resumo financeiro estimado
      </h2>
      <dl className="mt-2 space-y-1 text-sm">
        {planningEstimateRows(estimate).map((r) => (
          <div
            key={r.label}
            className={`flex justify-between gap-4 ${
              r.total
                ? "mt-2 border-t border-slate-200 pt-2 font-semibold text-slate-900"
                : "text-slate-700"
            }`}
          >
            <dt>{r.label}</dt>
            <dd>{r.value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-xs text-slate-500">
        {PLANNING_ESTIMATE_NOTICE} Dias de Beta e de garantia não contam como
        horas.
      </p>
    </section>
  );
}
