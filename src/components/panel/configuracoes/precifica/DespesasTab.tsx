"use client";

import { useEffect, useState, useCallback } from "react";
import { Plus, Trash2, Pencil, Tag, Loader2 } from "lucide-react";
import { Modal } from "@/components/panel/Modal";
import { CurrencyInput } from "@/components/panel/shared/CurrencyField";
import { currencyToNumber, formatCurrencyValue } from "@/lib/currency";
import {
  EXPENSE_PERIODICITIES,
  EXPENSE_PERIODICITY_LABELS,
  EXPENSE_KINDS,
  EXPENSE_KIND_LABELS,
  EXPENSE_KIND_HINTS,
  type ExpenseDTO,
  type ExpenseCategoryDTO,
  type ExpensePeriodicity,
  type ExpenseKind,
} from "@/lib/precifica/types";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

interface ExpenseForm {
  categoryId: string;
  name: string;
  amount: string;
  periodicity: ExpensePeriodicity;
  kind: ExpenseKind;
  startDate: string;
  endDate: string;
  active: boolean;
  notes: string;
}

function emptyForm(categoryId: string): ExpenseForm {
  return {
    categoryId,
    name: "",
    amount: "",
    periodicity: "MONTHLY",
    kind: "SHARED",
    startDate: "",
    endDate: "",
    active: true,
    notes: "",
  };
}

function toForm(e: ExpenseDTO): ExpenseForm {
  return {
    categoryId: e.categoryId,
    name: e.name,
    amount: formatCurrencyValue(e.amount),
    periodicity: e.periodicity,
    kind: e.kind,
    startDate: e.startDate ? e.startDate.slice(0, 10) : "",
    endDate: e.endDate ? e.endDate.slice(0, 10) : "",
    active: e.active,
    notes: e.notes ?? "",
  };
}

export function DespesasTab() {
  const [expenses, setExpenses] = useState<ExpenseDTO[]>([]);
  const [categories, setCategories] = useState<ExpenseCategoryDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<ExpenseDTO | null>(null);
  const [creating, setCreating] = useState(false);
  const [managingCats, setManagingCats] = useState(false);

  const load = useCallback(async () => {
    const [re, rc] = await Promise.all([
      fetch("/api/painel/precifica/despesas"),
      fetch("/api/painel/precifica/categorias-despesa"),
    ]);
    if (re.ok) setExpenses((await re.json()).expenses ?? []);
    if (rc.ok) setCategories((await rc.json()).categories ?? []);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const remove = async (id: string) => {
    if (!confirm("Excluir esta despesa?")) return;
    await fetch(`/api/painel/precifica/despesas/${id}`, { method: "DELETE" });
    setEditing(null);
    load();
  };

  const sharedMonthly = expenses
    .filter((e) => e.active && e.kind === "SHARED")
    .reduce((s, e) => s + e.monthlyAmount, 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-white">
            Despesas operacionais
          </p>
          <p className="text-[11px] text-navy-100/40">
            Compartilhadas ativas somam{" "}
            <span className="text-orange-300">{brl.format(sharedMonthly)}</span>
            /mês no custo por hora.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setManagingCats(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-2 text-xs font-medium text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white"
          >
            <Tag className="h-3.5 w-3.5" />
            Categorias
          </button>
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-3 py-2 text-xs font-semibold text-white shadow transition-transform hover:scale-[1.03]"
          >
            <Plus className="h-3.5 w-3.5" />
            Nova despesa
          </button>
        </div>
      </div>

      {loading ? (
        <p className="text-sm text-navy-100/40">Carregando despesas…</p>
      ) : expenses.length === 0 ? (
        <div className="rounded-xl border border-dashed border-white/10 p-8 text-center text-sm text-navy-100/40">
          Nenhuma despesa cadastrada. Comece pelas despesas compartilhadas
          (pró-labore, softwares, internet…).
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-white/10">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="bg-white/5 text-xs uppercase tracking-wide text-navy-100/50">
              <tr>
                <th className="px-3 py-2.5">Despesa</th>
                <th className="px-3 py-2.5">Categoria</th>
                <th className="px-3 py-2.5">Tipo</th>
                <th className="px-3 py-2.5 text-right">Valor</th>
                <th className="px-3 py-2.5 text-right">Mensal equiv.</th>
                <th className="px-3 py-2.5"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {expenses.map((e) => (
                <tr
                  key={e.id}
                  className={`hover:bg-white/5 ${e.active ? "" : "opacity-50"}`}
                >
                  <td className="px-3 py-2.5 font-medium text-white">
                    {e.name}
                    {!e.active && (
                      <span className="ml-2 text-[10px] text-navy-100/40">
                        inativa
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-navy-100/60">
                    {e.categoryName ?? "—"}
                  </td>
                  <td className="px-3 py-2.5 text-navy-100/60">
                    {EXPENSE_KIND_LABELS[e.kind]}
                  </td>
                  <td className="px-3 py-2.5 text-right text-navy-100/70">
                    {brl.format(e.amount)}
                    <span className="ml-1 text-[10px] text-navy-100/40">
                      /{EXPENSE_PERIODICITY_LABELS[e.periodicity].toLowerCase()}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-right font-medium text-orange-300">
                    {brl.format(e.monthlyAmount)}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => setEditing(e)}
                      className="rounded-lg p-1.5 text-navy-100/60 transition-colors hover:bg-white/5 hover:text-white"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {(creating || editing) && (
        <ExpenseModal
          initial={
            editing ? toForm(editing) : emptyForm(categories[0]?.id ?? "")
          }
          categories={categories}
          editingId={editing?.id ?? null}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
          onSaved={() => {
            setCreating(false);
            setEditing(null);
            load();
          }}
          onDelete={editing ? () => remove(editing.id) : undefined}
        />
      )}

      {managingCats && (
        <CategoriesModal
          categories={categories}
          onClose={() => setManagingCats(false)}
          onChanged={load}
        />
      )}
    </div>
  );
}

function ExpenseModal({
  initial,
  categories,
  editingId,
  onClose,
  onSaved,
  onDelete,
}: {
  initial: ExpenseForm;
  categories: ExpenseCategoryDTO[];
  editingId: string | null;
  onClose: () => void;
  onSaved: () => void;
  onDelete?: () => void;
}) {
  const [form, setForm] = useState<ExpenseForm>(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const set = <K extends keyof ExpenseForm>(k: K, v: ExpenseForm[K]) =>
    setForm((f) => ({ ...f, [k]: v }));

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const payload = {
        categoryId: form.categoryId,
        name: form.name,
        amount: currencyToNumber(form.amount),
        periodicity: form.periodicity,
        kind: form.kind,
        startDate: form.startDate || undefined,
        endDate: form.endDate || undefined,
        active: form.active,
        notes: form.notes || undefined,
      };
      const url = editingId
        ? `/api/painel/precifica/despesas/${editingId}`
        : "/api/painel/precifica/despesas";
      const res = await fetch(url, {
        method: editingId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao salvar");
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao salvar");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={editingId ? "Editar despesa" : "Nova despesa"}
      onClose={onClose}
    >
      <div className="space-y-4">
        <div>
          <label className={labelCls}>Nome</label>
          <input
            className={inputCls}
            placeholder="Ex.: Canva Pro"
            value={form.name}
            onChange={(e) => set("name", e.target.value)}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelCls}>Categoria</label>
            <select
              className={inputCls}
              value={form.categoryId}
              onChange={(e) => set("categoryId", e.target.value)}
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id} className="bg-navy-950">
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls}>Valor</label>
            <CurrencyInput
              value={form.amount}
              onChange={(v) => set("amount", v)}
            />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelCls}>Periodicidade</label>
            <select
              className={inputCls}
              value={form.periodicity}
              onChange={(e) =>
                set("periodicity", e.target.value as ExpensePeriodicity)
              }
            >
              {EXPENSE_PERIODICITIES.map((p) => (
                <option key={p} value={p} className="bg-navy-950">
                  {EXPENSE_PERIODICITY_LABELS[p]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls}>Tipo</label>
            <select
              className={inputCls}
              value={form.kind}
              onChange={(e) => set("kind", e.target.value as ExpenseKind)}
            >
              {EXPENSE_KINDS.map((k) => (
                <option key={k} value={k} className="bg-navy-950">
                  {EXPENSE_KIND_LABELS[k]}
                </option>
              ))}
            </select>
          </div>
        </div>
        <p className="rounded-lg bg-white/5 px-3 py-2 text-[11px] text-navy-100/50">
          {EXPENSE_KIND_HINTS[form.kind]}
        </p>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelCls}>Início (opcional)</label>
            <input
              type="date"
              className={inputCls}
              value={form.startDate}
              onChange={(e) => set("startDate", e.target.value)}
            />
          </div>
          <div>
            <label className={labelCls}>Fim / renovação (opcional)</label>
            <input
              type="date"
              className={inputCls}
              value={form.endDate}
              onChange={(e) => set("endDate", e.target.value)}
            />
          </div>
        </div>
        <label className="inline-flex items-center gap-2 text-sm text-navy-100/70">
          <input
            type="checkbox"
            checked={form.active}
            onChange={(e) => set("active", e.target.checked)}
            className="h-4 w-4 rounded border-white/20 bg-navy-950"
          />
          Despesa ativa (conta no custo por hora)
        </label>

        {error && <p className="text-xs text-red-400">{error}</p>}

        <div className="flex items-center justify-between pt-1">
          {onDelete ? (
            <button
              type="button"
              onClick={onDelete}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 px-3 py-1.5 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/10"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Excluir
            </button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg px-4 py-2 text-sm font-medium text-navy-100/60 hover:text-white"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={save}
              disabled={saving || !form.name || !form.categoryId}
              className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2 text-sm font-semibold text-white shadow disabled:opacity-50"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              Salvar
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function CategoriesModal({
  categories,
  onClose,
  onChanged,
}: {
  categories: ExpenseCategoryDTO[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const add = async () => {
    if (!newName.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/painel/precifica/categorias-despesa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newName.trim() }),
      });
      if (!res.ok) throw new Error((await res.json()).error || "Erro");
      setNewName("");
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    setError(null);
    const res = await fetch(`/api/painel/precifica/categorias-despesa/${id}`, {
      method: "DELETE",
    });
    if (!res.ok) {
      setError((await res.json()).error || "Erro ao excluir");
      return;
    }
    onChanged();
  };

  return (
    <Modal title="Categorias de despesa" onClose={onClose}>
      <div className="space-y-3">
        <div className="flex gap-2">
          <input
            className={inputCls}
            placeholder="Nova categoria"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && add()}
          />
          <button
            type="button"
            onClick={add}
            disabled={busy}
            className="shrink-0 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 text-sm font-semibold text-white disabled:opacity-50"
          >
            Adicionar
          </button>
        </div>
        {error && <p className="text-xs text-red-400">{error}</p>}
        <ul className="divide-y divide-white/5 rounded-xl border border-white/10">
          {categories.map((c) => (
            <li
              key={c.id}
              className="flex items-center justify-between px-3 py-2.5 text-sm"
            >
              <span className="text-white">
                {c.name}
                <span className="ml-2 text-[11px] text-navy-100/40">
                  {c.expenseCount ?? 0} despesa
                  {(c.expenseCount ?? 0) !== 1 ? "s" : ""}
                </span>
              </span>
              <button
                type="button"
                onClick={() => remove(c.id)}
                className="rounded-lg p-1.5 text-red-300/70 transition-colors hover:bg-white/5 hover:text-red-300"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </Modal>
  );
}
