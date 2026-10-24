"use client";

import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import { Save, Loader2 } from "lucide-react";
import { AD_PLATFORM_LABELS } from "@backend/lib/campanhas/constants";
import { sumMetrics, computeKpis } from "@backend/lib/campanhas/kpis";
import { brl, int, pct, dec } from "@backend/lib/campanhas/format";
import type {
  AdCampaignDTO,
  AdDailyEntryDTO,
  AdMetrics,
} from "@backend/lib/campanhas/types";

interface Props {
  clientId: string;
  year: number;
  month: number;
  refreshKey: number;
  selectedCampaignId: string | null;
  setSelectedCampaignId: (id: string) => void;
  onChanged: () => void;
}

type Row = AdDailyEntryDTO;

const METRIC_COLS: {
  key: keyof AdMetrics;
  label: string;
  money: boolean;
}[] = [
  { key: "spend", label: "Gasto", money: true },
  { key: "impressions", label: "Impressões", money: false },
  { key: "clicks", label: "Cliques", money: false },
  { key: "visits", label: "Visitas", money: false },
  { key: "carts", label: "Carrinhos", money: false },
  { key: "conversions", label: "Conversões", money: false },
  { key: "conversionValue", label: "Valor conv.", money: true },
  { key: "costOfSales", label: "Custo vendas", money: true },
];

const WEEKDAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

function weekday(iso: string): string {
  const d = new Date(`${iso}T00:00:00.000Z`);
  return WEEKDAYS[d.getUTCDay()];
}

export function DiarioView({
  clientId,
  year,
  month,
  refreshKey,
  selectedCampaignId,
  setSelectedCampaignId,
  onChanged,
}: Props) {
  const [campaigns, setCampaigns] = useState<AdCampaignDTO[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const firstLoad = useRef(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Lista de campanhas do período (para o seletor).
  useEffect(() => {
    fetch(
      `/api/painel/campanhas?clientId=${clientId}&year=${year}&month=${month}`,
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        const list: AdCampaignDTO[] = j?.campaigns ?? [];
        setCampaigns(list);
        if (list.length) {
          const stillThere =
            selectedCampaignId && list.some((c) => c.id === selectedCampaignId);
          if (!stillThere) setSelectedCampaignId(list[0].id);
        }
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId, year, month, refreshKey]);

  const loadDiario = useCallback((campaignId: string) => {
    if (firstLoad.current) {
      setLoading(true);
      firstLoad.current = false;
    }
    fetch(`/api/painel/campanhas/${campaignId}/diario`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        setRows(j?.diario?.days ?? []);
        setDirty(false);
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (selectedCampaignId) loadDiario(selectedCampaignId);
  }, [selectedCampaignId, loadDiario]);

  const totals = useMemo(() => sumMetrics(rows), [rows]);
  const kpis = useMemo(() => computeKpis(totals), [totals]);

  function setCell(idx: number, key: keyof AdMetrics, raw: string) {
    const n = raw === "" ? 0 : Number(raw.replace(",", "."));
    setRows((prev) =>
      prev.map((r, i) =>
        i === idx ? { ...r, [key]: Number.isFinite(n) ? n : 0 } : r,
      ),
    );
    setDirty(true);
  }

  async function save() {
    if (!selectedCampaignId) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/painel/campanhas/${selectedCampaignId}/diario`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            entries: rows.map((r) => ({
              date: r.date,
              spend: r.spend,
              impressions: r.impressions,
              clicks: r.clicks,
              visits: r.visits,
              carts: r.carts,
              conversions: r.conversions,
              conversionValue: r.conversionValue,
              costOfSales: r.costOfSales,
            })),
          }),
        },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao salvar diário");
      setRows(json.diario.days);
      setDirty(false);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao salvar");
    } finally {
      setSaving(false);
    }
  }

  if (campaigns.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-white/10 p-8 text-center text-sm text-navy-100/40">
        Nenhuma campanha neste mês. Crie uma campanha na aba “Campanhas” para
        lançar o diário.
      </div>
    );
  }

  const selected = campaigns.find((c) => c.id === selectedCampaignId);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <label className="mb-1 block text-xs font-medium text-navy-100/60">
            Campanha
          </label>
          <select
            value={selectedCampaignId ?? ""}
            onChange={(e) => setSelectedCampaignId(e.target.value)}
            className="min-w-[260px] rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40"
          >
            {campaigns.map((c) => (
              <option key={c.id} value={c.id} className="bg-navy-950">
                {AD_PLATFORM_LABELS[c.platform]} · {c.name}
              </option>
            ))}
          </select>
        </div>
        <button
          type="button"
          onClick={save}
          disabled={saving || !dirty}
          className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-40"
        >
          {saving ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Save className="h-4 w-4" />
          )}
          {dirty ? "Salvar diário" : "Salvo"}
        </button>
      </div>

      {selected?.dailyBudget != null && (
        <p className="text-xs text-navy-100/40">
          Verba diária: {brl(selected.dailyBudget)} · % usada no mês:{" "}
          {pct(selected.budgetUsedPct)}
        </p>
      )}

      {error && (
        <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-400">
          {error}
        </p>
      )}

      {loading ? (
        <p className="text-sm text-navy-100/40">Carregando diário…</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-white/10">
          <table className="w-full min-w-[960px] text-right text-sm">
            <thead className="bg-white/5 text-xs uppercase tracking-wide text-navy-100/50">
              <tr>
                <th className="sticky left-0 z-10 bg-navy-900 px-3 py-2.5 text-left">
                  Dia
                </th>
                {METRIC_COLS.map((m) => (
                  <th key={m.key} className="px-2 py-2.5">
                    {m.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {rows.map((r, idx) => (
                <tr key={r.date} className="hover:bg-white/5">
                  <td className="sticky left-0 z-10 bg-navy-950/80 px-3 py-1.5 text-left text-navy-100/70">
                    <span className="font-medium text-white">{r.day}</span>{" "}
                    <span className="text-[11px] text-navy-100/40">
                      {weekday(r.date)}
                    </span>
                  </td>
                  {METRIC_COLS.map((m) => (
                    <td key={m.key} className="px-1 py-1">
                      <input
                        type="number"
                        step={m.money ? "0.01" : "1"}
                        min="0"
                        value={r[m.key] === 0 ? "" : r[m.key]}
                        placeholder="0"
                        onChange={(e) => setCell(idx, m.key, e.target.value)}
                        className="w-24 rounded-md border border-white/10 bg-navy-950/60 px-2 py-1 text-right text-sm text-white placeholder:text-navy-100/20 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40"
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-white/10 bg-white/5 font-medium text-white">
              <tr>
                <td className="sticky left-0 z-10 bg-navy-900 px-3 py-2.5 text-left">
                  Total
                </td>
                {METRIC_COLS.map((m) => (
                  <td key={m.key} className="px-2 py-2.5">
                    {m.money ? brl(totals[m.key]) : int(totals[m.key])}
                  </td>
                ))}
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {/* KPIs do diário */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Mini label="CPC" value={brl(kpis.cpc)} />
        <Mini label="CPM" value={brl(kpis.cpm)} />
        <Mini label="CTR" value={pct(kpis.ctr)} />
        <Mini label="CPA" value={brl(kpis.cpa)} />
        <Mini
          label="ROAS"
          value={kpis.roas == null ? "—" : `${dec(kpis.roas)}x`}
        />
        <Mini label="Ticket" value={brl(kpis.ticket)} />
        <Mini label="Resultado" value={brl(kpis.resultado)} />
      </div>
    </div>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-white/10 bg-white/5 px-3 py-2">
      <p className="text-[11px] text-navy-100/50">{label}</p>
      <p className="text-sm font-semibold text-white">{value}</p>
    </div>
  );
}
