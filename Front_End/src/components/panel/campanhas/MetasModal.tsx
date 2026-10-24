"use client";

import { useState } from "react";
import { Modal } from "@frontend/components/panel/Modal";
import type { AdGoalsDTO } from "@backend/lib/campanhas/types";
import { CurrencyInput } from "@frontend/components/panel/shared/CurrencyField";
import { formatCurrencyValue } from "@backend/lib/currency";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";

interface MetaDef {
  key: "ctr" | "cpc" | "cpm" | "cpa";
  label: string;
  unit: string;
  hint: string;
}

const METAS: MetaDef[] = [
  {
    key: "ctr",
    label: "CTR",
    unit: "%",
    hint: "Maior é melhor — Ótimo acima da 2ª faixa.",
  },
  {
    key: "cpc",
    label: "CPC",
    unit: "R$",
    hint: "Menor é melhor — Ótimo abaixo da 1ª faixa.",
  },
  {
    key: "cpm",
    label: "CPM",
    unit: "R$",
    hint: "Menor é melhor — Ótimo abaixo da 1ª faixa.",
  },
  {
    key: "cpa",
    label: "CPA",
    unit: "R$",
    hint: "Menor é melhor — Ótimo abaixo da 1ª faixa.",
  },
];

type GoalsForm = Record<string, string>;

function toForm(g: AdGoalsDTO): GoalsForm {
  const v = (n: number) => (n ? String(n) : "");
  const money = (n: number) => (n ? formatCurrencyValue(n) : "");
  return {
    ctrBom: v(g.ctrBom),
    ctrOtimo: v(g.ctrOtimo),
    cpcBom: money(g.cpcBom),
    cpcOtimo: money(g.cpcOtimo),
    cpmBom: money(g.cpmBom),
    cpmOtimo: money(g.cpmOtimo),
    cpaBom: money(g.cpaBom),
    cpaOtimo: money(g.cpaOtimo),
  };
}

/** Modal de definição das metas (semáforo Ruim/Bom/Ótimo) por cliente. */
export function MetasModal({
  clientId,
  initial,
  onClose,
  onSaved,
}: {
  clientId: string;
  initial: AdGoalsDTO;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState<GoalsForm>(toForm(initial));
  const [notes, setNotes] = useState(initial.notes ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const set = (key: string, value: string) =>
    setForm((f) => ({ ...f, [key]: value }));

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/painel/campanhas/metas", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId, ...form, notes }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao salvar metas");
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao salvar");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title="Metas de performance" onClose={onClose}>
      <div className="space-y-4">
        <p className="text-xs text-navy-100/50">
          Defina as faixas para o semáforo. Deixe em branco (0) para não avaliar
          um indicador.
        </p>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {METAS.map((m) => (
            <div
              key={m.key}
              className="rounded-xl border border-white/10 bg-white/5 p-3"
            >
              <div className="mb-2 flex items-baseline justify-between">
                <span className="text-sm font-semibold text-white">
                  {m.label}{" "}
                  <span className="text-[11px] font-normal text-navy-100/40">
                    ({m.unit})
                  </span>
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="mb-1 block text-[11px] text-amber-300">
                    Bom a partir de
                  </span>
                  {m.unit === "R$" ? (
                    <CurrencyInput
                      value={form[`${m.key}Bom`]}
                      onChange={(v) => set(`${m.key}Bom`, v)}
                    />
                  ) : (
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={form[`${m.key}Bom`]}
                      onChange={(e) => set(`${m.key}Bom`, e.target.value)}
                      className={inputCls}
                    />
                  )}
                </label>
                <label className="block">
                  <span className="mb-1 block text-[11px] text-emerald-300">
                    Ótimo a partir de
                  </span>
                  {m.unit === "R$" ? (
                    <CurrencyInput
                      value={form[`${m.key}Otimo`]}
                      onChange={(v) => set(`${m.key}Otimo`, v)}
                    />
                  ) : (
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={form[`${m.key}Otimo`]}
                      onChange={(e) => set(`${m.key}Otimo`, e.target.value)}
                      className={inputCls}
                    />
                  )}
                </label>
              </div>
              <p className="mt-1.5 text-[10px] leading-tight text-navy-100/40">
                {m.hint}
              </p>
            </div>
          ))}
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-navy-100/60">
            Observações
          </label>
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
            {saving ? "Salvando…" : "Salvar metas"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
