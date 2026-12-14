"use client";

/**
 * Gastos Variáveis (Feature-007) — uma aba por categoria, sobre os mesmos
 * lançamentos do Financeiro Pessoal. Criar, editar e excluir usam as peças e
 * as rotas do Financeiro (`InvoiceForm`, `InvoiceEditModal`), então a mudança
 * aparece nas duas telas.
 *
 * Total, orçamento, saldo, limites e estouro vêm prontos do servidor
 * (`GET /api/painel/financeiro/gastos-variaveis`); a tela não calcula.
 *
 * A página não decide acesso nem lê o espaço no servidor: a API responde 404
 * fora do espaço que tem Gastos Variáveis, e a tela mostra a recusa. O espaço
 * (cores e categorias) vem do `space` da resposta, via `getSpace` puro.
 */

import { useCallback, useEffect, useState } from "react";
import {
  CalendarDays,
  CalendarRange,
  Pencil,
  PiggyBank,
  Plus,
  Scale,
  ShoppingCart,
  Trash2,
  Wallet,
} from "lucide-react";
import { Modal } from "@frontend/components/panel/Modal";
import { PanelPage } from "@frontend/components/panel/PanelPage";
import { Kpi } from "@frontend/components/panel/Dashboard";
import { ProgressBar } from "@frontend/components/panel/shared/ProgressBar";
import { InvoiceForm } from "./InvoiceForm";
import { InvoiceEditModal } from "./InvoiceEditModal";
import { InvoiceStatusBadge } from "./InvoiceStatusBadge";
import { OrcamentosModal } from "./OrcamentosModal";
import { PARTICULAR_YEARS_AHEAD } from "./PeriodoFiltro";
import {
  PAYMENT_METHOD_LABELS,
  type InvoiceDTO,
  type PaymentMethod,
} from "@backend/lib/financeiro/types";
import { brl, fmtDate, MONTH_OPTIONS } from "@backend/lib/financeiro/format";
import {
  VARIABLE_EXPENSE_TABS,
  findVariableExpenseTab,
  type VariableExpenseSlug,
} from "@backend/lib/financeiro/gastos-variaveis";
import type { VariableExpenseTabSummary } from "@backend/lib/financeiro/orcamentos";
import { getSpace } from "@backend/lib/spaces/config";

interface GastosResponse {
  tabs: VariableExpenseTabSummary[];
  invoices: InvoiceDTO[];
  canDelete: boolean;
  space: string;
}

const selectCls =
  "rounded-lg border border-white/10 bg-navy-950/60 px-3 py-1.5 text-sm text-white focus:border-orange-400/60 focus:outline-none";

const money = (v: number | null | undefined) =>
  v == null ? "—" : brl.format(v);

/** Mantém a aba na URL (`?aba=`) para sobreviver ao recarregar. */
function writeAbaToUrl(slug: VariableExpenseSlug) {
  const url = new URL(window.location.href);
  url.searchParams.set("aba", slug);
  window.history.replaceState(null, "", url.toString());
}

export function GastosVariaveisView({ initialAba }: { initialAba?: string }) {
  const [aba, setAba] = useState<VariableExpenseSlug>(
    () => findVariableExpenseTab(initialAba)?.slug ?? "alimentacao",
  );
  const [year, setYear] = useState(() => new Date().getFullYear());
  const [month, setMonth] = useState(() => new Date().getMonth() + 1);
  const [data, setData] = useState<GastosResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [showOrcamentos, setShowOrcamentos] = useState(false);
  const [editing, setEditing] = useState<{
    invoice: InvoiceDTO;
    confirmDelete: boolean;
  } | null>(null);

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        aba,
        month: String(month),
        year: String(year),
      });
      const res = await fetch(
        `/api/painel/financeiro/gastos-variaveis?${params.toString()}`,
      );
      const j = await res.json().catch(() => null);
      if (!res.ok) {
        setError(j?.error || "Não foi possível carregar os gastos.");
        return;
      }
      setData(j);
    } catch {
      setError("Sem resposta do servidor.");
    } finally {
      setLoading(false);
    }
  }, [aba, month, year]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const selectTab = (slug: VariableExpenseSlug) => {
    setAba(slug);
    writeAbaToUrl(slug);
  };

  const space = data ? getSpace(data.space) : null;
  const tabInfo = VARIABLE_EXPENSE_TABS.find((t) => t.slug === aba)!;
  const current = data?.tabs.find((t) => t.slug === aba);
  const summary = current?.summary;
  const currentYear = new Date().getFullYear();
  // 2 para trás, o atual e os da frente.
  const years = Array.from(
    { length: 3 + PARTICULAR_YEARS_AHEAD },
    (_, i) => currentYear - 2 + i,
  );
  const periodo = `${MONTH_OPTIONS[month - 1]} de ${year}`;

  return (
    <PanelPage>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <ShoppingCart
            className={`h-6 w-6 ${space?.accent.text ?? "text-navy-100/60"}`}
          />
          <h1 className="text-2xl font-bold text-white">Gastos Variáveis</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Mês"
            value={month}
            onChange={(e) => setMonth(Number(e.target.value))}
            className={selectCls}
          >
            {MONTH_OPTIONS.map((label, idx) => (
              <option key={label} value={idx + 1} className="bg-navy-950">
                {label}
              </option>
            ))}
          </select>
          <select
            aria-label="Ano"
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
            className={selectCls}
          >
            {years.map((y) => (
              <option key={y} value={y} className="bg-navy-950">
                {y}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setShowOrcamentos(true)}
            disabled={!data}
            className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-sm font-medium text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white disabled:opacity-50"
          >
            <PiggyBank className="h-4 w-4" aria-hidden="true" />
            Ajustar orçamento
          </button>
          <button
            type="button"
            onClick={() => setShowForm(true)}
            disabled={!data}
            className={`inline-flex items-center gap-2 rounded-lg bg-gradient-to-r ${space?.accent.badge ?? "from-orange-500 to-orange-400"} px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-50 disabled:hover:scale-100`}
          >
            <Plus className="h-4 w-4" />
            Novo gasto
          </button>
        </div>
      </div>

      <div
        role="tablist"
        aria-label="Categorias de gastos variáveis"
        className="relative mb-4 flex gap-1 overflow-x-auto rounded-lg border border-white/10 p-1"
      >
        {VARIABLE_EXPENSE_TABS.map((t) => {
          const over = data?.tabs.find((x) => x.slug === t.slug)?.summary.over;
          return (
            <button
              key={t.slug}
              type="button"
              role="tab"
              id={`aba-${t.slug}`}
              aria-controls="gastos-painel"
              aria-selected={aba === t.slug}
              onClick={() => selectTab(t.slug)}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                aba === t.slug
                  ? "bg-white/10 text-white"
                  : "text-navy-100/60 hover:text-white"
              }`}
            >
              {t.label}
              {over && (
                <>
                  <span
                    className="h-2 w-2 rounded-full bg-red-500"
                    aria-hidden="true"
                  />
                  <span className="sr-only">(orçamento estourado)</span>
                </>
              )}
            </button>
          );
        })}
      </div>

      <div role="tabpanel" id="gastos-painel" aria-labelledby={`aba-${aba}`}>
        {error && (
          <p
            role="alert"
            className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2 text-sm text-red-200"
          >
            {error}
          </p>
        )}

        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Kpi
            icon={Wallet}
            label="Gasto no mês"
            value={loading && !data ? "—" : money(summary?.spent)}
            accent="text-orange-300"
          />
          <Kpi
            icon={PiggyBank}
            label="Orçamento"
            value={money(summary?.budget)}
            accent="text-sky-300"
          />
          <Kpi
            icon={Scale}
            label="Saldo"
            value={money(summary?.remaining)}
            accent={summary?.over ? "text-red-400" : "text-emerald-300"}
          />
          <Kpi
            icon={CalendarDays}
            label="Limite diário"
            value={money(summary?.dailyLimit)}
            accent="text-violet-300"
          />
          <Kpi
            icon={CalendarRange}
            label="Limite semanal"
            value={money(summary?.weeklyLimit)}
            accent="text-violet-300"
          />
        </div>

        {summary && summary.budget != null && (
          <div className="mb-6">
            <ProgressBar
              percent={summary.percent}
              label={`Orçamento de ${tabInfo.label} usado`}
              valueText={`${summary.percent ?? 0}% do orçamento`}
              tone={summary.over ? "danger" : "default"}
            />
            <div className="mt-1 flex justify-between text-[11px] text-navy-100/50">
              <span>{summary.percent ?? 0}% do orçamento</span>
              {current?.budget.inherited && current.budget.source && (
                <span>
                  Orçamento herdado de{" "}
                  {String(current.budget.source.month).padStart(2, "0")}/
                  {current.budget.source.year}
                </span>
              )}
            </div>
            {summary.over && (
              <p
                role="alert"
                className="mt-3 rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-2 text-sm font-medium text-red-200"
              >
                Orçamento de {tabInfo.label} estourado em{" "}
                {money(Math.abs(summary.remaining ?? 0))} em {periodo}.
              </p>
            )}
          </div>
        )}
        {summary && summary.budget == null && !loading && (
          <p className="mb-6 text-xs text-navy-100/50">
            Sem orçamento para {tabInfo.label} em {periodo}.{" "}
            <button
              type="button"
              onClick={() => setShowOrcamentos(true)}
              className="text-orange-300 underline-offset-2 hover:underline"
            >
              Definir orçamento
            </button>
          </p>
        )}

        <div className="relative overflow-x-auto rounded-xl border border-white/10">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b border-white/10 text-left text-xs text-navy-100/50">
                <th className="px-4 py-2 font-medium">Data</th>
                <th className="px-4 py-2 font-medium">Descrição</th>
                <th className="px-4 py-2 text-right font-medium">Valor</th>
                <th className="px-4 py-2 font-medium">Forma</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2 text-right font-medium">
                  <span className="sr-only">Ações</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {loading && !data ? (
                <tr>
                  <td
                    colSpan={6}
                    className="px-4 py-8 text-center text-navy-100/50"
                  >
                    Carregando…
                  </td>
                </tr>
              ) : !data || data.invoices.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="px-4 py-8 text-center text-navy-100/50"
                  >
                    Nenhum gasto de {tabInfo.label} em {periodo}.
                  </td>
                </tr>
              ) : (
                data.invoices.map((i) => (
                  <tr
                    key={i.id}
                    className="border-b border-white/5 last:border-0 hover:bg-white/5"
                  >
                    <td className="px-4 py-2 text-navy-100/70">
                      {fmtDate(i.dueDate)}
                    </td>
                    <td className="px-4 py-2 text-white">{i.description}</td>
                    <td className="px-4 py-2 text-right font-medium text-white">
                      {brl.format(i.amount)}
                    </td>
                    <td className="px-4 py-2 text-navy-100/70">
                      {i.paymentMethod
                        ? PAYMENT_METHOD_LABELS[
                            i.paymentMethod as PaymentMethod
                          ]
                        : "—"}
                    </td>
                    <td className="px-4 py-2">
                      <InvoiceStatusBadge invoice={i} />
                    </td>
                    <td className="px-4 py-2">
                      <div className="flex justify-end gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            setEditing({ invoice: i, confirmDelete: false })
                          }
                          aria-label={`Editar ${i.description}`}
                          className="rounded-md p-1.5 text-navy-100/60 transition-colors hover:bg-white/10 hover:text-white"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        {data.canDelete && (
                          <button
                            type="button"
                            onClick={() =>
                              setEditing({ invoice: i, confirmDelete: true })
                            }
                            aria-label={`Excluir ${i.description}`}
                            className="rounded-md p-1.5 text-red-300/70 transition-colors hover:bg-red-500/10 hover:text-red-300"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {showForm && (
        <Modal
          title={`Novo gasto — ${tabInfo.label}`}
          onClose={() => setShowForm(false)}
        >
          <InvoiceForm
            defaultType="PAYABLE"
            defaultCategory={tabInfo.category}
            defaultStatus="PAID"
            categories={space?.categories}
            showClientField={false}
            onCancel={() => setShowForm(false)}
            onSuccess={() => {
              setShowForm(false);
              fetchData();
            }}
          />
        </Modal>
      )}
      {editing && (
        <InvoiceEditModal
          invoice={editing.invoice}
          canDelete={data?.canDelete ?? false}
          categories={space?.categories}
          showClientField={false}
          initialConfirmDelete={editing.confirmDelete}
          onClose={() => setEditing(null)}
          onChanged={() => {
            setEditing(null);
            fetchData();
          }}
        />
      )}
      {showOrcamentos && (
        <OrcamentosModal
          year={year}
          month={month}
          onClose={() => setShowOrcamentos(false)}
          onSaved={() => {
            setShowOrcamentos(false);
            fetchData();
          }}
        />
      )}
    </PanelPage>
  );
}
