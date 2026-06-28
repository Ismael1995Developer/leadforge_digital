"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Pencil,
  Wallet,
  TrendingUp,
  Target,
  MousePointerClick,
} from "lucide-react";
import { Modal } from "@/components/panel/Modal";
import { AD_PLATFORM_LABELS } from "@/lib/campanhas/constants";
import { brl, int, pct, dec } from "@/lib/campanhas/format";
import type { AdResumoDTO } from "@/lib/campanhas/types";

interface Props {
  clientId: string;
  year: number;
  month: number;
  refreshKey: number;
  onChanged: () => void;
}

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

function Kpi({
  label,
  value,
  accent = "text-white",
  hint,
}: {
  label: string;
  value: string;
  accent?: string;
  hint?: string;
}) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/5 p-4">
      <p className="text-xs text-navy-100/50">{label}</p>
      <p className={`mt-1 text-xl font-bold ${accent}`}>{value}</p>
      {hint && <p className="mt-0.5 text-[11px] text-navy-100/40">{hint}</p>}
    </div>
  );
}

export function VisaoGeral({
  clientId,
  year,
  month,
  refreshKey,
  onChanged,
}: Props) {
  const [data, setData] = useState<AdResumoDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    fetch(
      `/api/painel/campanhas/resumo?clientId=${clientId}&year=${year}&month=${month}`,
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setData(j?.resumo ?? null))
      .finally(() => setLoading(false));
  }, [clientId, year, month]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  if (loading) {
    return <p className="text-sm text-navy-100/40">Carregando visão geral…</p>;
  }
  if (!data) {
    return (
      <p className="text-sm text-navy-100/40">Não foi possível carregar.</p>
    );
  }

  const { budget, totals, kpis, platforms, remainingBudget, budgetUsedPct } =
    data;

  return (
    <div className="space-y-6">
      {/* Orçamento */}
      <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-white">
            <Wallet className="h-4 w-4 text-orange-300" />
            Orçamento do mês
          </h2>
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white"
          >
            <Pencil className="h-3.5 w-3.5" />
            Editar orçamento
          </button>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi label="Orçamento total" value={brl(budget.totalBudget)} />
          <Kpi
            label="Gasto no mês"
            value={brl(totals.spend)}
            accent="text-orange-300"
            hint={pct(budgetUsedPct) + " da verba"}
          />
          <Kpi
            label="Restante"
            value={brl(remainingBudget)}
            accent={remainingBudget < 0 ? "text-red-300" : "text-emerald-300"}
          />
          <Kpi
            label="ROAS"
            value={kpis.roas == null ? "—" : `${dec(kpis.roas)}x`}
            accent="text-cyan-300"
          />
        </div>
      </div>

      {/* KPIs principais */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Impressões" value={int(totals.impressions)} />
        <Kpi
          label="Cliques"
          value={int(totals.clicks)}
          hint={"CTR " + pct(kpis.ctr)}
        />
        <Kpi label="CPC" value={brl(kpis.cpc)} />
        <Kpi label="CPM" value={brl(kpis.cpm)} />
        <Kpi label="Conversões" value={int(totals.conversions)} />
        <Kpi label="CPA" value={brl(kpis.cpa)} />
        <Kpi label="Valor de conversão" value={brl(totals.conversionValue)} />
        <Kpi
          label="Ticket médio"
          value={brl(kpis.ticket)}
          hint={"Conv. " + pct(kpis.convRate)}
        />
      </div>

      {/* Por plataforma */}
      <div className="grid gap-4 lg:grid-cols-2">
        {platforms.map((p) => {
          const usedPct =
            p.budget > 0 ? (p.totals.spend / p.budget) * 100 : null;
          return (
            <div
              key={p.platform}
              className="rounded-2xl border border-white/10 bg-white/5 p-5"
            >
              <div className="mb-3 flex items-center justify-between">
                <h3 className="inline-flex items-center gap-2 font-semibold text-white">
                  {p.platform === "FACEBOOK" ? (
                    <Target className="h-4 w-4 text-blue-300" />
                  ) : (
                    <MousePointerClick className="h-4 w-4 text-emerald-300" />
                  )}
                  {AD_PLATFORM_LABELS[p.platform]}
                </h3>
                <span className="rounded-full bg-white/5 px-2 py-0.5 text-xs text-navy-100/50">
                  {p.campaigns} camp.
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <Kpi label="Orçamento" value={brl(p.budget)} />
                <Kpi
                  label="Gasto"
                  value={brl(p.totals.spend)}
                  accent="text-orange-300"
                  hint={pct(usedPct) + " usado"}
                />
                <Kpi
                  label="ROAS"
                  value={p.kpis.roas == null ? "—" : `${dec(p.kpis.roas)}x`}
                  accent="text-cyan-300"
                />
                <Kpi label="Cliques" value={int(p.totals.clicks)} />
                <Kpi label="CPC" value={brl(p.kpis.cpc)} />
                <Kpi label="Conversões" value={int(p.totals.conversions)} />
              </div>
            </div>
          );
        })}
      </div>

      <p className="inline-flex items-center gap-1.5 text-xs text-navy-100/40">
        <TrendingUp className="h-3.5 w-3.5" />
        KPIs calculados a partir dos lançamentos do Diário.
      </p>

      {editing && (
        <OrcamentoModal
          clientId={clientId}
          year={year}
          month={month}
          initial={budget}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            load();
            onChanged();
          }}
        />
      )}
    </div>
  );
}

function OrcamentoModal({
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
  initial: AdResumoDTO["budget"];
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
        <div className="grid gap-4 sm:grid-cols-2">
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
