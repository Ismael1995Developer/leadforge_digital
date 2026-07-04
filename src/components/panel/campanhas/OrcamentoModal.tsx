"use client";

import { useState } from "react";
import { Modal } from "@/components/panel/Modal";
import type { AdBudgetDTO } from "@/lib/campanhas/types";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

/** Modal de edição do orçamento mensal (total + Facebook + Google). */
export function OrcamentoModal({
  clientId,
  year,
  month,
  initial,
  onClose,
  onSaved,
}: {
  clientId: string;
  year: number;
  month: number;
  initial: AdBudgetDTO;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [total, setTotal] = useState(String(initial.totalBudget || ""));
  const [fb, setFb] = useState(String(initial.facebookBudget || ""));
  const [google, setGoogle] = useState(String(initial.googleBudget || ""));
  const [notes, setNotes] = useState(initial.notes ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/painel/campanhas/orcamento", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId,
          periodYear: year,
          periodMonth: month,
          totalBudget: total,
          facebookBudget: fb,
          googleBudget: google,
          notes,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao salvar orçamento");
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao salvar");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title="Orçamento do mês" onClose={onClose}>
      <div className="space-y-4">
        <div>
          <label className={labelCls}>Orçamento total (R$)</label>
          <input
            type="number"
            step="0.01"
            value={total}
            onChange={(e) => setTotal(e.target.value)}
            className={inputCls}
          />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className={labelCls}>Orçamento Facebook (R$)</label>
            <input
              type="number"
              step="0.01"
              value={fb}
              onChange={(e) => setFb(e.target.value)}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Orçamento Google (R$)</label>
            <input
              type="number"
              step="0.01"
              value={google}
              onChange={(e) => setGoogle(e.target.value)}
              className={inputCls}
            />
          </div>
        </div>
        <div>
          <label className={labelCls}>Observações</label>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={2}
            className={inputCls}
          />
        </div>
        {error && (
          <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-400">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-3 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-4 py-2 text-sm font-medium text-navy-100/60 transition-colors hover:text-white"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={save}
            disabled={saving}
            className="rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-5 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-50"
          >
            {saving ? "Salvando…" : "Salvar orçamento"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
