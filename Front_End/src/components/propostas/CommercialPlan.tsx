import type { BillingPlanV2 } from "@backend/lib/propostas/billing-plan";
import type { CommercialTermsV2 } from "@backend/lib/propostas/commercial-terms";
import {
  contractTermLabel,
  enabledPaymentMethodLabels,
  RECURRING_CADENCE_LABELS,
} from "@backend/lib/propostas/commercial-display";

const brlFromCents = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

function money(cents: number): string {
  return brlFromCents.format(cents / 100);
}

export function CommercialPlan({
  plan,
  recurringCadenceMonths,
  terms,
  tone = "light",
}: {
  plan: BillingPlanV2;
  recurringCadenceMonths: number;
  terms?: CommercialTermsV2;
  tone?: "light" | "dark";
}) {
  const dark = tone === "dark";
  const methods = terms ? enabledPaymentMethodLabels(terms) : [];
  const panel = dark
    ? "border-white/10 bg-navy-950/45"
    : "border-blue-100 bg-blue-50/50";
  const muted = dark ? "text-navy-100/60" : "text-slate-500";
  const strong = dark ? "text-white" : "text-navy-950";

  return (
    <div className={`space-y-4 rounded-2xl border p-4 ${panel}`}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <p
            className={`text-[10px] font-semibold uppercase tracking-wide ${muted}`}
          >
            Vigência contratual
          </p>
          <p className={`mt-1 text-sm font-bold ${strong}`}>
            {contractTermLabel(plan.termMonths)}
          </p>
        </div>
        <div>
          <p
            className={`text-[10px] font-semibold uppercase tracking-wide ${muted}`}
          >
            Cobrança recorrente
          </p>
          <p className={`mt-1 text-sm font-bold ${strong}`}>
            {RECURRING_CADENCE_LABELS[recurringCadenceMonths] ??
              `A cada ${recurringCadenceMonths} meses`}
          </p>
        </div>
      </div>

      <div className="space-y-2">
        {plan.cycles.map((cycle) => (
          <div
            key={cycle.monthOffset}
            className={`grid grid-cols-[minmax(70px,1fr)_repeat(3,minmax(82px,1fr))] gap-2 rounded-xl border px-3 py-2 text-xs ${
              dark ? "border-white/10 bg-white/5" : "border-slate-200 bg-white"
            }`}
          >
            <span className={`font-bold ${strong}`}>
              Mês {cycle.monthOffset + 1}
            </span>
            <span className={muted}>
              <span className="block text-[9px] uppercase">Recorrente</span>
              <strong className={strong}>{money(cycle.recurringCents)}</strong>
            </span>
            <span className={muted}>
              <span className="block text-[9px] uppercase">Avulsos</span>
              <strong className={strong}>{money(cycle.setupCents)}</strong>
            </span>
            <span className={muted}>
              <span className="block text-[9px] uppercase">Total</span>
              <strong className={dark ? "text-emerald-300" : "text-blue-700"}>
                {money(cycle.totalCents)}
              </strong>
            </span>
          </div>
        ))}
      </div>

      <div
        className={`grid gap-2 border-t pt-3 text-xs sm:grid-cols-3 ${dark ? "border-white/10" : "border-blue-100"}`}
      >
        <p className={muted}>
          Recorrente total
          <strong className={`block text-sm ${strong}`}>
            {money(plan.recurringTotalCents)}
          </strong>
        </p>
        <p className={muted}>
          Avulsos total
          <strong className={`block text-sm ${strong}`}>
            {money(plan.setupTotalCents)}
          </strong>
        </p>
        <p className={muted}>
          Total do contrato
          <strong
            className={`block text-base ${dark ? "text-emerald-300" : "text-blue-700"}`}
          >
            {money(plan.contractTotalCents)}
          </strong>
        </p>
      </div>

      {terms ? (
        <div
          className={`border-t pt-3 ${dark ? "border-white/10" : "border-blue-100"}`}
        >
          <p
            className={`text-[10px] font-semibold uppercase tracking-wide ${muted}`}
          >
            Formas de pagamento negociadas
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {methods.map((method) => (
              <span
                key={method}
                className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                  dark
                    ? "bg-white/10 text-blue-100"
                    : "bg-blue-100 text-blue-800"
                }`}
              >
                {method}
              </span>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
