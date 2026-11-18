"use client";

/**
 * Visão financeira da empresa (Feature-005): soma dos espaços consolidados,
 * por espaço e no total, com o período anterior e a meta da empresa. Só
 * mostra o que o backend calculou — nenhum total é refeito aqui.
 */

import { useEffect, useId, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Building2,
  CalendarClock,
  CircleDollarSign,
  Clock,
  HandCoins,
  Landmark,
  Receipt,
  TrendingUp,
  TriangleAlert,
} from "lucide-react";
import type {
  ConsolidatedFigures,
  ConsolidatedFinanceDTO,
  ConsolidatedGoalsDTO,
} from "@backend/lib/financeiro/consolidated";
import { brl, MONTH_OPTIONS } from "@backend/lib/financeiro/format";
import { formatGoalValue } from "@backend/lib/goals/metrics-meta";
import {
  CONSOLIDATED_SPACE_IDS,
  getSpace,
  type SpaceId,
} from "@backend/lib/spaces/config";
import { Kpi } from "@frontend/components/panel/Dashboard";
import { PanelPage } from "@frontend/components/panel/PanelPage";
import { GoalCard } from "@frontend/components/panel/metas/GoalCard";
import { GoalYearChart } from "@frontend/components/panel/metas/LazyGoalYearChart";

const money = (v: number | null) => (v == null ? "—" : brl.format(v));
const hours = (min: number) => formatGoalValue("MINUTES", min);

const selectCls =
  "rounded-lg border border-white/10 bg-navy-950/60 px-2 py-1.5 text-sm text-white focus:border-emerald-400/60 focus:outline-none";

function periodLabel(p: { year: number; month?: number }): string {
  return p.month == null
    ? String(p.year)
    : `${MONTH_OPTIONS[p.month - 1]}/${p.year}`;
}

function variation(now: number, before: number): string {
  if (before === 0) return now === 0 ? "—" : "novo";
  const pct = ((now - before) / Math.abs(before)) * 100;
  return `${pct > 0 ? "+" : ""}${pct.toLocaleString("pt-BR", {
    maximumFractionDigits: 1,
  })}%`;
}

/** Linhas da comparação e da tabela por espaço: rótulo + campo + formato. */
const ROWS: {
  key: keyof ConsolidatedFigures;
  label: string;
  format: (v: number) => string;
}[] = [
  { key: "recebidoCaixa", label: "Receita recebida (caixa)", format: money },
  { key: "receitaFaturada", label: "Receita faturada", format: money },
  { key: "pendente", label: "Pendente a receber", format: money },
  { key: "despesas", label: "Despesas", format: money },
  { key: "resultado", label: "Resultado", format: money },
  { key: "receitaPrevista", label: "Prevista (horas)", format: money },
  { key: "horasFaturaveisMin", label: "Horas faturáveis", format: hours },
];

function useJson<T>(url: string | null) {
  const [state, setState] = useState<{
    data: T | null;
    error: string | null;
    loading: boolean;
  }>({ data: null, error: null, loading: true });
  useEffect(() => {
    if (!url) return;
    let alive = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    fetch(url, { cache: "no-store" })
      .then(async (res) => {
        const body = await res.json().catch(() => null);
        if (!alive) return;
        if (!res.ok) {
          setState({
            data: null,
            loading: false,
            error:
              body?.error || "Não foi possível carregar a visão da empresa.",
          });
          return;
        }
        setState({ data: body as T, loading: false, error: null });
      })
      .catch(() => {
        if (alive) {
          setState({
            data: null,
            loading: false,
            error: "Não foi possível carregar a visão da empresa.",
          });
        }
      });
    return () => {
      alive = false;
    };
  }, [url]);
  return state;
}

export function ConsolidatedFinanceView() {
  const ids = useId();
  const today = new Date();
  const [year, setYear] = useState(today.getFullYear());
  const [month, setMonth] = useState<number | "ano">(today.getMonth() + 1);
  const [spaces, setSpaces] = useState<SpaceId[]>([...CONSOLIDATED_SPACE_IDS]);

  const params = new URLSearchParams({ year: String(year) });
  if (month !== "ano") params.set("month", String(month));
  if (spaces.length < CONSOLIDATED_SPACE_IDS.length) {
    params.set("spaces", spaces.join(","));
  }
  const finance = useJson<ConsolidatedFinanceDTO>(
    spaces.length ? `/api/painel/financeiro/consolidado?${params}` : null,
  );
  const goals = useJson<ConsolidatedGoalsDTO>(
    "/api/painel/financeiro/consolidado/metas",
  );

  const dto = finance.data;
  const total = dto?.total;
  const years = Array.from({ length: 5 }, (_, i) => today.getFullYear() - i);
  const toggle = (id: SpaceId) =>
    setSpaces((cur) =>
      cur.includes(id) ? cur.filter((s) => s !== id) : [...cur, id],
    );

  return (
    <PanelPage className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Building2 className="h-6 w-6 text-emerald-300" aria-hidden="true" />
          <div>
            <h1 className="text-2xl font-bold text-white">Visão da empresa</h1>
            <p className="text-xs text-navy-100/60">
              Soma dos espaços consolidados. Cada lançamento continua no espaço
              de origem.
            </p>
          </div>
        </div>
        <Link
          href="/dashboard/financeiro"
          className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-sm text-navy-100/70 hover:bg-white/5 hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Financeiro do espaço
        </Link>
      </header>

      <section
        aria-label="Filtros"
        className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-white/5 p-3"
      >
        <label className="flex items-center gap-2 text-xs text-navy-100/70">
          Período
          <select
            className={selectCls}
            value={month}
            onChange={(e) =>
              setMonth(
                e.target.value === "ano" ? "ano" : Number(e.target.value),
              )
            }
          >
            {MONTH_OPTIONS.map((label, i) => (
              <option key={label} value={i + 1} className="bg-navy-950">
                {label}
              </option>
            ))}
            <option value="ano" className="bg-navy-950">
              Ano inteiro
            </option>
          </select>
        </label>
        <label className="flex items-center gap-2 text-xs text-navy-100/70">
          Ano
          <select
            className={selectCls}
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
          >
            {years.map((y) => (
              <option key={y} value={y} className="bg-navy-950">
                {y}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="flex flex-wrap items-center gap-3">
          <legend className="sr-only">Espaços</legend>
          {CONSOLIDATED_SPACE_IDS.map((id) => (
            <label
              key={id}
              className="flex items-center gap-1.5 text-xs text-navy-100/80"
            >
              <input
                type="checkbox"
                className="h-3.5 w-3.5 accent-emerald-500"
                checked={spaces.includes(id)}
                onChange={() => toggle(id)}
              />
              {getSpace(id).name}
            </label>
          ))}
        </fieldset>
      </section>

      {!spaces.length ? (
        <p className="text-sm text-navy-100/60">
          Escolha ao menos um espaço para ver os números.
        </p>
      ) : finance.loading && !dto ? (
        <p className="text-sm text-navy-100/50" role="status">
          Carregando…
        </p>
      ) : finance.error ? (
        <p className="text-sm text-red-300" role="alert">
          {finance.error}
        </p>
      ) : dto && total ? (
        <>
          {dto.partial && (
            <p className="flex items-center gap-2 rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              <TriangleAlert className="h-4 w-4" aria-hidden="true" />
              Totais parciais: salários, pró-labore e distribuição de lucro não
              entram para este acesso.
            </p>
          )}

          <section aria-labelledby={`${ids}-geral`} className="space-y-3">
            <h2
              id={`${ids}-geral`}
              className="text-sm font-semibold text-white"
            >
              Visão geral · {periodLabel(dto.period)}
            </h2>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Kpi
                icon={HandCoins}
                label="Receita recebida (caixa)"
                value={money(total.recebidoCaixa)}
                accent="text-emerald-300"
              />
              <Kpi
                icon={Receipt}
                label="Receita faturada (competência)"
                value={money(total.receitaFaturada)}
                accent="text-cyan-300"
              />
              <Kpi
                icon={Landmark}
                label="Despesas"
                value={money(total.despesas)}
                accent="text-red-300"
              />
              <Kpi
                icon={TrendingUp}
                label="Resultado"
                value={money(total.resultado)}
                accent="text-orange-300"
              />
              <Kpi
                icon={CircleDollarSign}
                label="Pendente a receber"
                value={money(total.pendente)}
                accent="text-yellow-300"
              />
              <Kpi
                icon={TriangleAlert}
                label={`Em atraso, a receber e a pagar (${total.emAtrasoCount})`}
                value={money(total.emAtrasoTotal)}
                accent="text-red-300"
              />
              <Kpi
                icon={CalendarClock}
                label="Prevista (horas a faturar)"
                value={money(total.receitaPrevista)}
                accent="text-navy-100/60"
              />
              <Kpi
                icon={Clock}
                label="Horas faturáveis"
                value={hours(total.horasFaturaveisMin)}
                accent="text-navy-100/60"
              />
            </div>
            <p className="text-[11px] text-navy-100/50">
              Caixa: pago no período, sem repasse de mídia ou custo de terceiro.
              Competência: vencimento no período, como na tela Financeiro de
              cada espaço. Prevista ainda não é receita.
            </p>
          </section>

          <section aria-labelledby={`${ids}-espacos`} className="space-y-3">
            <h2
              id={`${ids}-espacos`}
              className="text-sm font-semibold text-white"
            >
              Resultados por espaço
            </h2>
            <div className="overflow-x-auto rounded-xl border border-white/10">
              <table className="w-full min-w-[40rem] text-left text-xs">
                <thead className="bg-white/5 text-navy-100/60">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">
                      Indicador
                    </th>
                    {dto.spaces.map((s) => (
                      <th
                        key={s.space}
                        scope="col"
                        className="px-3 py-2 text-right font-medium"
                      >
                        {s.spaceName}
                      </th>
                    ))}
                    <th
                      scope="col"
                      className="px-3 py-2 text-right font-medium"
                    >
                      Total
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5 text-white">
                  {ROWS.map((row) => (
                    <tr key={row.key}>
                      <th
                        scope="row"
                        className="px-3 py-2 font-normal text-navy-100/70"
                      >
                        {row.label}
                      </th>
                      {dto.spaces.map((s) => (
                        <td key={s.space} className="px-3 py-2 text-right">
                          {row.format(s[row.key] as number)}
                        </td>
                      ))}
                      <td className="px-3 py-2 text-right font-semibold">
                        {row.format(total[row.key] as number)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section aria-labelledby={`${ids}-comp`} className="space-y-3">
            <h2 id={`${ids}-comp`} className="text-sm font-semibold text-white">
              Comparativo: {periodLabel(dto.period)} ×{" "}
              {periodLabel(dto.previousPeriod)}
            </h2>
            <div className="overflow-x-auto rounded-xl border border-white/10">
              <table className="w-full min-w-[28rem] text-left text-xs">
                <thead className="bg-white/5 text-navy-100/60">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">
                      Indicador
                    </th>
                    <th
                      scope="col"
                      className="px-3 py-2 text-right font-medium"
                    >
                      {periodLabel(dto.period)}
                    </th>
                    <th
                      scope="col"
                      className="px-3 py-2 text-right font-medium"
                    >
                      {periodLabel(dto.previousPeriod)}
                    </th>
                    <th
                      scope="col"
                      className="px-3 py-2 text-right font-medium"
                    >
                      Variação
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5 text-white">
                  {ROWS.map((row) => {
                    const now = total[row.key] as number;
                    const before = dto.previousTotal[row.key] as number;
                    return (
                      <tr key={row.key}>
                        <th
                          scope="row"
                          className="px-3 py-2 font-normal text-navy-100/70"
                        >
                          {row.label}
                        </th>
                        <td className="px-3 py-2 text-right">
                          {row.format(now)}
                        </td>
                        <td className="px-3 py-2 text-right text-navy-100/70">
                          {row.format(before)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {variation(now, before)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : null}

      <section aria-labelledby={`${ids}-metas`} className="space-y-3">
        <h2 id={`${ids}-metas`} className="text-sm font-semibold text-white">
          Meta da empresa
        </h2>
        {goals.loading ? (
          <p className="text-sm text-navy-100/50" role="status">
            Carregando…
          </p>
        ) : goals.error ? (
          <p className="text-sm text-red-300" role="alert">
            {goals.error}
          </p>
        ) : goals.data && goals.data.overview.goals.length ? (
          <div className="grid gap-3 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
            {goals.data.overview.goals.map((item) => (
              <GoalCard key={item.goalId} item={item} />
            ))}
            {goals.data.year && <GoalYearChart view={goals.data.year} />}
          </div>
        ) : (
          <p className="text-sm text-navy-100/60">
            Nenhuma meta da empresa para este ano.{" "}
            <Link
              href="/dashboard/configuracoes"
              className="text-emerald-300 underline-offset-2 hover:underline"
            >
              Definir em Configurações › Meta da empresa
            </Link>
            .
          </p>
        )}
        <p className="text-[11px] text-navy-100/50">
          As metas de cada espaço continuam independentes e aparecem no
          Dashboard de cada um.
        </p>
      </section>
    </PanelPage>
  );
}
