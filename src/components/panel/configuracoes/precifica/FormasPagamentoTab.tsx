"use client";

import { useEffect, useState, useCallback } from "react";
import { Plus, Trash2, Pencil, Loader2 } from "lucide-react";
import { Modal } from "@/components/panel/Modal";
import { CurrencyInput } from "@/components/panel/shared/CurrencyField";
import { currencyToNumber, formatCurrencyValue } from "@/lib/currency";
import {
  FEE_POLICIES,
  FEE_POLICY_LABELS,
  type PaymentMethodDTO,
  type FeePolicy,
} from "@/lib/precifica/types";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

interface Form {
  name: string;
  feePercentage: string; // em %
  feeFixed: string; // mascarado
  maxInstallments: string;
  settlementDays: string;
  feePolicy: FeePolicy;
  active: boolean;
}

function toForm(p: PaymentMethodDTO): Form {
  return {
    name: p.name,
    feePercentage: String(Math.round(p.feePercentage * 10000) / 100),
    feeFixed: formatCurrencyValue(p.feeFixed),
    maxInstallments: String(p.maxInstallments),
    settlementDays: String(p.settlementDays),
    feePolicy: p.feePolicy,
    active: p.active,
  };
}

const EMPTY: Form = {
  name: "",
  feePercentage: "0",
  feeFixed: "0,00",
  maxInstallments: "1",
  settlementDays: "0",
  feePolicy: "PASS_ON",
  active: true,
};

export function FormasPagamentoTab() {
  const [methods, setMethods] = useState<PaymentMethodDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<PaymentMethodDTO | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    const r = await fetch("/api/painel/precifica/formas-pagamento");
    if (r.ok) setMethods((await r.json()).methods ?? []);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const remove = async (id: string) => {
    if (!confirm("Excluir esta forma de pagamento?")) return;
    await fetch(`/api/painel/precifica/formas-pagamento/${id}`, {
      method: "DELETE",
    });
    setEditing(null);
    load();
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm font-medium text-white">Formas de pagamento</p>
          <p className="text-[11px] text-navy-100/40">
            Cada forma tem taxa própria; a proposta recalcula conforme a
            condição escolhida.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreating(true)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-3 py-2 text-xs font-semibold text-white shadow transition-transform hover:scale-[1.03]"
        >
          <Plus className="h-3.5 w-3.5" />
          Nova forma
        </button>
      </div>

      {loading ? (
        <p className="text-sm text-navy-100/40">Carregando formas…</p>
      ) : methods.length === 0 ? (
        <div className="rounded-xl border border-dashed border-white/10 p-8 text-center text-sm text-navy-100/40">
          Nenhuma forma de pagamento. Ex.: Pix, Boleto, Cartão à vista, Cartão
          parcelado.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-white/10">
          <table className="w-full min-w-[680px] text-left text-sm">
            <thead className="bg-white/5 text-xs uppercase tracking-wide text-navy-100/50">
              <tr>
                <th className="px-3 py-2.5">Forma</th>
                <th className="px-3 py-2.5 text-right">Taxa %</th>
                <th className="px-3 py-2.5 text-right">Taxa fixa</th>
                <th className="px-3 py-2.5 text-right">Parcelas</th>
                <th className="px-3 py-2.5">Política</th>
                <th className="px-3 py-2.5"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {methods.map((m) => (
                <tr
                  key={m.id}
                  className={`hover:bg-white/5 ${m.active ? "" : "opacity-50"}`}
                >
                  <td className="px-3 py-2.5 font-medium text-white">
                    {m.name}
                  </td>
                  <td className="px-3 py-2.5 text-right text-navy-100/70">
                    {(m.feePercentage * 100).toLocaleString("pt-BR", {
                      maximumFractionDigits: 2,
                    })}
                    %
                  </td>
                  <td className="px-3 py-2.5 text-right text-navy-100/70">
                    {brl.format(m.feeFixed)}
                  </td>
                  <td className="px-3 py-2.5 text-right text-navy-100/70">
                    {m.maxInstallments}x
                  </td>
                  <td className="px-3 py-2.5 text-navy-100/60">
                    {FEE_POLICY_LABELS[m.feePolicy]}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => setEditing(m)}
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
        <MethodModal
          initial={editing ? toForm(editing) : EMPTY}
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
    </div>
  );
}

function MethodModal({
  initial,
  editingId,
  onClose,
  onSaved,
  onDelete,
}: {
  initial: Form;
  editingId: string | null;
  onClose: () => void;
  onSaved: () => void;
  onDelete?: () => void;
}) {
  const [form, setForm] = useState<Form>(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const set = <K extends keyof Form>(k: K, v: Form[K]) =>
    setForm((f) => ({ ...f, [k]: v }));

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const url = editingId
        ? `/api/painel/precifica/formas-pagamento/${editingId}`
        : "/api/painel/precifica/formas-pagamento";
      const res = await fetch(url, {
        method: editingId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: form.name,
          feePercentage: (Number(form.feePercentage) || 0) / 100,
          feeFixed: currencyToNumber(form.feeFixed),
          maxInstallments: Number(form.maxInstallments) || 1,
          settlementDays: Number(form.settlementDays) || 0,
          feePolicy: form.feePolicy,
          active: form.active,
        }),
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
      title={
        editingId ? "Editar forma de pagamento" : "Nova forma de pagamento"
      }
      onClose={onClose}
    >
      <div className="space-y-4">
        <div>
          <label className={labelCls}>Nome</label>
          <input
            className={inputCls}
            placeholder="Ex.: Cartão parcelado"
            value={form.name}
            onChange={(e) => set("name", e.target.value)}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelCls}>Taxa (%)</label>
            <div className="relative">
              <input
                type="number"
                step="0.01"
                min="0"
                max="100"
                className={`${inputCls} pr-8`}
                value={form.feePercentage}
                onChange={(e) => set("feePercentage", e.target.value)}
              />
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-navy-100/40">
                %
              </span>
            </div>
          </div>
          <div>
            <label className={labelCls}>Taxa fixa</label>
            <CurrencyInput
              value={form.feeFixed}
              onChange={(v) => set("feeFixed", v)}
            />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelCls}>Máx. parcelas</label>
            <input
              type="number"
              min="1"
              max="48"
              className={inputCls}
              value={form.maxInstallments}
              onChange={(e) => set("maxInstallments", e.target.value)}
            />
          </div>
          <div>
            <label className={labelCls}>Prazo de recebimento (dias)</label>
            <input
              type="number"
              min="0"
              max="365"
              className={inputCls}
              value={form.settlementDays}
              onChange={(e) => set("settlementDays", e.target.value)}
            />
          </div>
        </div>
        <div>
          <label className={labelCls}>Política da taxa</label>
          <select
            className={inputCls}
            value={form.feePolicy}
            onChange={(e) => set("feePolicy", e.target.value as FeePolicy)}
          >
            {FEE_POLICIES.map((p) => (
              <option key={p} value={p} className="bg-navy-950">
                {FEE_POLICY_LABELS[p]}
              </option>
            ))}
          </select>
        </div>
        <label className="inline-flex items-center gap-2 text-sm text-navy-100/70">
          <input
            type="checkbox"
            checked={form.active}
            onChange={(e) => set("active", e.target.checked)}
            className="h-4 w-4 rounded border-white/20 bg-navy-950"
          />
          Forma ativa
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
              disabled={saving || !form.name}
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
