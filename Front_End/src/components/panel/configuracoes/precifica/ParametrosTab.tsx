"use client";

import { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import { Check, Loader2, Clock, Calculator, ArrowUpRight } from "lucide-react";
import type {
  PricingSettingsDTO,
  CostPerHourDTO,
} from "@backend/lib/precifica/types";
import { describeApiError } from "@backend/lib/shared/api-errors";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

/** Estado do formulário: percentuais como número inteiro/decimal em % (0-100). */
interface FormState {
  productiveHoursMonth: string;
  defaultMargin: string;
  minimumMargin: string;
  operationalReserve: string;
  defaultTaxRate: string;
  defaultCommission: string;
  roundingMode: string;
}

/** Opções fixas de arredondamento (sem valor livre — ver motor.ts). */
const ROUNDING_OPTIONS: { value: string; label: string }[] = [
  { value: "NONE", label: "Sem arredondamento (centavos)" },
  { value: "MULT_5", label: "Múltiplos de R$ 5 (final 0 ou 5)" },
  { value: "MULT_10", label: "Múltiplos de R$ 10 (final 0)" },
  { value: "EVEN", label: "Valor inteiro par" },
  { value: "ODD", label: "Valor inteiro ímpar" },
];

function toForm(s: PricingSettingsDTO): FormState {
  const pct = (n: number) => String(Math.round(n * 10000) / 100);
  return {
    productiveHoursMonth: String(s.productiveHoursMonth || ""),
    defaultMargin: pct(s.defaultMargin),
    minimumMargin: pct(s.minimumMargin),
    operationalReserve: pct(s.operationalReserve),
    defaultTaxRate: pct(s.defaultTaxRate),
    defaultCommission: pct(s.defaultCommission),
    roundingMode: s.roundingMode || "MULT_10",
  };
}

/** Campo de percentual (mostra % mas envia fração 0-1). */
function PctField({
  id,
  label,
  value,
  onChange,
  hint,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  hint?: string;
}) {
  return (
    <div>
      <label className={labelCls} htmlFor={id}>
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          type="number"
          step="0.01"
          min="0"
          max="100"
          className={`${inputCls} pr-8`}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-navy-100/40">
          %
        </span>
      </div>
      {hint && <p className="mt-1 text-[11px] text-navy-100/40">{hint}</p>}
    </div>
  );
}

export function ParametrosTab() {
  const [form, setForm] = useState<FormState | null>(null);
  const [cost, setCost] = useState<CostPerHourDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  // Mensagem de sucesso — inclui quantos preços do catálogo o recálculo
  // automático atualizou junto com o save.
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadCost = useCallback(() => {
    fetch("/api/painel/precifica/custo-hora")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j?.cost && setCost(j.cost));
  }, []);

  useEffect(() => {
    Promise.all([
      fetch("/api/painel/precifica/settings").then((r) =>
        r.ok ? r.json() : null,
      ),
      fetch("/api/painel/precifica/custo-hora").then((r) =>
        r.ok ? r.json() : null,
      ),
    ])
      .then(([s, c]) => {
        if (s?.settings) setForm(toForm(s.settings));
        if (c?.cost) setCost(c.cost);
      })
      .finally(() => setLoading(false));
  }, []);

  const set = (key: keyof FormState, value: string) =>
    setForm((f) => (f ? { ...f, [key]: value } : f));

  const save = async () => {
    if (!form) return;
    setSaving(true);
    setError(null);
    setSaved(null);
    try {
      const pct = (v: string) => (Number(v) || 0) / 100;
      const res = await fetch("/api/painel/precifica/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productiveHoursMonth: Number(form.productiveHoursMonth) || 0,
          defaultMargin: pct(form.defaultMargin),
          minimumMargin: pct(form.minimumMargin),
          operationalReserve: pct(form.operationalReserve),
          defaultTaxRate: pct(form.defaultTaxRate),
          defaultCommission: pct(form.defaultCommission),
          roundingMode: form.roundingMode,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(describeApiError(json));
      setForm(toForm(json.settings));
      const changed = json.recalc?.changed ?? 0;
      setSaved(
        changed > 0
          ? `Salvo! ${changed} preço(s) de serviço recalculados.`
          : "Salvo! Nenhum preço de serviço precisou mudar.",
      );
      setTimeout(() => setSaved(null), 5000);
      loadCost();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao salvar");
    } finally {
      setSaving(false);
    }
  };

  if (loading || !form) {
    return <p className="text-sm text-navy-100/40">Carregando parâmetros…</p>;
  }

  return (
    <div className="space-y-5">
      {/* Custo por hora (derivado das contas a pagar recorrentes do Financeiro) */}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-white/10 bg-navy-950/40 p-4">
          <p className="inline-flex items-center gap-1.5 text-[11px] text-navy-100/50">
            <Calculator className="h-3.5 w-3.5" />
            Custo operacional mensal
          </p>
          <p className="mt-1 text-xl font-bold text-white">
            {cost ? brl.format(cost.monthlyOperationalCost) : "—"}
          </p>
          <p className="mt-0.5 text-[11px] text-navy-100/40">
            gasto anual ÷ 12 · {cost?.sharedExpenseCount ?? 0} despesa(s)
            recorrente(s)
          </p>
        </div>
        <div className="rounded-xl border border-white/10 bg-navy-950/40 p-4">
          <p className="inline-flex items-center gap-1.5 text-[11px] text-navy-100/50">
            <Clock className="h-3.5 w-3.5" />
            Horas produtivas / mês
          </p>
          <p className="mt-1 text-xl font-bold text-white">
            {cost?.productiveHoursMonth ?? 0}h
          </p>
        </div>
        <div className="rounded-xl border border-orange-400/30 bg-orange-500/10 p-4">
          <p className="text-[11px] text-orange-200/70">Custo-base por hora</p>
          <p className="mt-1 text-xl font-bold text-orange-200">
            {cost?.baseCostPerHour != null
              ? brl.format(cost.baseCostPerHour)
              : "—"}
          </p>
          <p className="mt-0.5 text-[11px] text-orange-200/50">
            custo operacional ÷ horas produtivas
          </p>
        </div>
      </div>

      <div className="flex items-start justify-between gap-3 rounded-lg border border-white/10 bg-navy-950/40 px-3 py-2.5 text-xs text-navy-100/50">
        <p>
          O custo operacional acima é a média mensal do gasto{" "}
          <b className="text-navy-100/70">recorrente</b> do ano (soma das contas
          a pagar recorrentes de jan–dez ÷ 12){" "}
          <b className="text-navy-100/70">do espaço atual</b>, lida
          automaticamente do Financeiro — despesas sem cliente vinculado
          (pró-labore, softwares, hospedagem...). Renovações anuais entram
          diluídas em 12 meses. Cadastre ou edite essas despesas por lá — não há
          cadastro duplicado aqui.
        </p>
        <Link
          href="/dashboard/financeiro"
          className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-orange-300 hover:underline"
        >
          Abrir Financeiro <ArrowUpRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      {(cost?.productiveHoursMonth ?? 0) === 0 && (
        <p className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          Defina as horas produtivas mensais para o sistema calcular o custo por
          hora. Sem isso, nenhum serviço pode ser cotado pelo motor.
        </p>
      )}
      {(cost?.sharedExpenseCount ?? 0) === 0 && (
        <p className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          Nenhuma conta a pagar recorrente encontrada no Financeiro. Sem
          despesas, o custo operacional fica zerado.
        </p>
      )}

      {/* Formulário de parâmetros */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <label className={labelCls} htmlFor="ph">
            Horas produtivas mensais
          </label>
          <input
            id="ph"
            type="number"
            step="0.5"
            min="0"
            className={inputCls}
            value={form.productiveHoursMonth}
            onChange={(e) => set("productiveHoursMonth", e.target.value)}
          />
          <p className="mt-1 text-[11px] text-navy-100/40">
            Horas realmente vendáveis (desconta admin, reuniões, prospecção).
          </p>
        </div>
        <PctField
          id="dm"
          label="Margem padrão"
          value={form.defaultMargin}
          onChange={(v) => set("defaultMargin", v)}
          hint="Usada no preço recomendado."
        />
        <PctField
          id="mm"
          label="Margem mínima"
          value={form.minimumMargin}
          onChange={(v) => set("minimumMargin", v)}
          hint="Abaixo disso, exige aprovação admin."
        />
        <PctField
          id="or"
          label="Reserva operacional"
          value={form.operationalReserve}
          onChange={(v) => set("operationalReserve", v)}
          hint="Imprevistos, retrabalho e risco."
        />
        <PctField
          id="tx"
          label="Impostos padrão"
          value={form.defaultTaxRate}
          onChange={(v) => set("defaultTaxRate", v)}
          hint="Estimativa sobre a venda."
        />
        <PctField
          id="cm"
          label="Comissão comercial"
          value={form.defaultCommission}
          onChange={(v) => set("defaultCommission", v)}
          hint="Destinada à venda, quando aplicável."
        />
        <div>
          <label className={labelCls} htmlFor="rr">
            Arredondamento do preço final
          </label>
          <select
            id="rr"
            className={inputCls}
            value={form.roundingMode}
            onChange={(e) => set("roundingMode", e.target.value)}
          >
            {ROUNDING_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <p className="mt-1 text-[11px] text-navy-100/40">
            Como fechar o valor calculado — sem números quebrados na proposta.
          </p>
        </div>
      </div>

      {error && <p className="text-xs text-red-400">{error}</p>}

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={save}
          disabled={saving}
          className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-50"
        >
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          {saving ? "Salvando e recalculando preços…" : "Salvar parâmetros"}
        </button>
        {saved && (
          <span className="inline-flex items-center gap-1.5 text-xs text-emerald-300">
            <Check className="h-3.5 w-3.5" /> {saved}
          </span>
        )}
      </div>
    </div>
  );
}
