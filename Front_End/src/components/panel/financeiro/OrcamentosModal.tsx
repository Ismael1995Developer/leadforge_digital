"use client";

/**
 * Orçamento do mês por aba de Gastos Variáveis (Feature-007). Aberto pelo
 * botão "Orçamentos" do Financeiro Pessoal e pelo "Ajustar orçamento" da
 * página de Gastos Variáveis.
 *
 * Mês sem orçamento próprio herda o último definido; deixar o campo vazio
 * grava "sem orçamento a partir deste mês". Só as linhas alteradas vão para o
 * servidor — salvar sem mexer não fixa no mês o valor herdado.
 */

import { useEffect, useState } from "react";
import { Modal } from "@frontend/components/panel/Modal";
import { CurrencyInput } from "@frontend/components/panel/shared/CurrencyField";
import { VARIABLE_EXPENSE_TABS } from "@backend/lib/financeiro/gastos-variaveis";
import { MONTH_OPTIONS } from "@backend/lib/financeiro/format";
import { currencyToNumber, formatCurrencyValue } from "@backend/lib/currency";

interface BudgetRow {
  category: string;
  amount: number | null;
  source: { year: number; month: number } | null;
  inherited: boolean;
}

const mesAno = (s: { year: number; month: number }) =>
  `${String(s.month).padStart(2, "0")}/${s.year}`;

export function OrcamentosModal({
  year,
  month,
  onClose,
  onSaved,
}: {
  year: number;
  month: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [rows, setRows] = useState<BudgetRow[] | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let vivo = true;
    fetch(`/api/painel/financeiro/orcamentos?month=${month}&year=${year}`)
      .then(async (res) => {
        const j = await res.json().catch(() => null);
        if (!vivo) return;
        if (!res.ok) {
          setError(j?.error || "Não foi possível carregar os orçamentos.");
          return;
        }
        const budgets: BudgetRow[] = j.budgets ?? [];
        setRows(budgets);
        setValues(
          Object.fromEntries(
            budgets.map((b) => [
              b.category,
              b.amount == null ? "" : formatCurrencyValue(b.amount),
            ]),
          ),
        );
      })
      .catch(() => vivo && setError("Sem resposta do servidor."));
    return () => {
      vivo = false;
    };
  }, [year, month]);

  const save = async () => {
    if (!rows) return;
    const items = rows
      .map((r) => {
        const texto = values[r.category] ?? "";
        const amount = texto ? currencyToNumber(texto) : null;
        return { category: r.category, amount, before: r.amount };
      })
      .filter((i) => i.amount !== i.before)
      .map(({ category, amount }) => ({ category, amount }));
    if (items.length === 0) {
      onClose();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/painel/financeiro/orcamentos", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ year, month, items }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => null);
        setError(j?.error || "Não foi possível salvar os orçamentos.");
        return;
      }
      onSaved();
    } catch {
      setError("Sem resposta do servidor.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={`Orçamentos — ${MONTH_OPTIONS[month - 1]} de ${year}`}
      onClose={onClose}
    >
      <p className="mb-4 text-xs text-navy-100/60">
        Um mês sem orçamento próprio repete o último valor definido. Deixe o
        campo vazio para ficar sem orçamento a partir deste mês.
      </p>
      {!rows && !error && (
        <p className="text-sm text-navy-100/50">Carregando…</p>
      )}
      {rows && (
        <div className="space-y-3">
          {VARIABLE_EXPENSE_TABS.map((t) => {
            const row = rows.find((r) => r.category === t.category);
            const id = `orcamento-${t.slug}`;
            return (
              <div key={t.slug}>
                <label
                  htmlFor={id}
                  className="mb-1 block text-xs font-medium text-navy-100/60"
                >
                  {t.label}
                </label>
                <CurrencyInput
                  id={id}
                  value={values[t.category] ?? ""}
                  placeholder="Sem orçamento"
                  onChange={(v) =>
                    setValues((prev) => ({ ...prev, [t.category]: v }))
                  }
                />
                {row?.inherited && row.source && (
                  <p className="mt-1 text-[11px] text-navy-100/40">
                    {row.amount == null
                      ? `Sem orçamento desde ${mesAno(row.source)}`
                      : `Herdado de ${mesAno(row.source)}`}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm text-red-300">
          {error}
        </p>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          disabled={saving}
          className="rounded-lg px-4 py-2 text-sm font-medium text-navy-100/60 transition-colors hover:text-white disabled:opacity-50"
        >
          Cancelar
        </button>
        <button
          type="button"
          onClick={save}
          disabled={saving || !rows}
          className="rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-5 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-50"
        >
          {saving ? "Salvando..." : "Salvar"}
        </button>
      </div>
    </Modal>
  );
}
