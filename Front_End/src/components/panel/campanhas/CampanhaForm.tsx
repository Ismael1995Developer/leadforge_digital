"use client";

import { useState } from "react";
import {
  AD_PLATFORMS,
  FUNNEL_STAGES,
  AUDIENCE_GROUPS,
  KPI_OPTIONS,
  campaignTypesFor,
  objectiveOptionsFor,
  objectiveLabelFor,
  type AdPlatform,
} from "@backend/lib/campanhas/constants";
import type { AdCampaignDTO } from "@backend/lib/campanhas/types";
import { CurrencyInput } from "@frontend/components/panel/shared/CurrencyField";
import { formatCurrencyValue } from "@backend/lib/currency";

interface Props {
  clientId: string;
  year: number;
  month: number;
  initial?: AdCampaignDTO;
  onSuccess: () => void;
  onCancel: () => void;
}

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

export function CampanhaForm({
  clientId,
  year,
  month,
  initial,
  onSuccess,
  onCancel,
}: Props) {
  const isEdit = Boolean(initial);
  const [platform, setPlatform] = useState<AdPlatform>(
    initial?.platform ?? "FACEBOOK",
  );
  const [name, setName] = useState(initial?.name ?? "");
  const [campaignType, setCampaignType] = useState(initial?.campaignType ?? "");
  const [objective, setObjective] = useState(initial?.objective ?? "");
  const [funnelStage, setFunnelStage] = useState(initial?.funnelStage ?? "");
  const [audienceGroup, setAudienceGroup] = useState(
    initial?.audienceGroup ?? "",
  );
  const [kpiPrincipal, setKpiPrincipal] = useState(initial?.kpiPrincipal ?? "");
  const [dailyBudget, setDailyBudget] = useState(
    initial?.dailyBudget != null
      ? formatCurrencyValue(initial.dailyBudget)
      : "",
  );
  const [startDate, setStartDate] = useState(
    initial?.startDate ? initial.startDate.slice(0, 10) : "",
  );
  const [endDate, setEndDate] = useState(
    initial?.endDate ? initial.endDate.slice(0, 10) : "",
  );
  const [active, setActive] = useState(initial?.active ?? true);
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const payload = {
      clientId,
      platform,
      name,
      campaignType,
      objective,
      funnelStage,
      audienceGroup,
      kpiPrincipal,
      dailyBudget,
      periodYear: year,
      periodMonth: month,
      startDate,
      endDate,
      active,
      notes,
    };
    try {
      const res = await fetch(
        isEdit
          ? `/api/painel/campanhas/${initial!.id}`
          : "/api/painel/campanhas",
        {
          method: isEdit ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao salvar campanha");
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao salvar");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls}>Plataforma *</label>
          <select
            value={platform}
            onChange={(e) => {
              setPlatform(e.target.value as AdPlatform);
              setCampaignType("");
              setObjective("");
            }}
            className={inputCls}
          >
            {AD_PLATFORMS.map((p) => (
              <option key={p.value} value={p.value} className="bg-navy-950">
                {p.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelCls}>Nome do anúncio *</label>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ex.: [Conversão] Coleção Verão"
            className={inputCls}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls}>Tipo de campanha</label>
          <select
            value={campaignType}
            onChange={(e) => setCampaignType(e.target.value)}
            className={inputCls}
          >
            <option value="" className="bg-navy-950">
              —
            </option>
            {campaignTypesFor(platform).map((t) => (
              <option key={t} value={t} className="bg-navy-950">
                {t}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelCls}>{objectiveLabelFor(platform)}</label>
          <select
            value={objective}
            onChange={(e) => setObjective(e.target.value)}
            className={inputCls}
          >
            <option value="" className="bg-navy-950">
              —
            </option>
            {objectiveOptionsFor(platform).map((o) => (
              <option key={o} value={o} className="bg-navy-950">
                {o}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls}>Etapa do funil</label>
          <select
            value={funnelStage}
            onChange={(e) => setFunnelStage(e.target.value)}
            className={inputCls}
          >
            <option value="" className="bg-navy-950">
              —
            </option>
            {FUNNEL_STAGES.map((f) => (
              <option key={f.value} value={f.value} className="bg-navy-950">
                {f.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelCls}>Grupo de público</label>
          <select
            value={audienceGroup}
            onChange={(e) => setAudienceGroup(e.target.value)}
            className={inputCls}
          >
            <option value="" className="bg-navy-950">
              —
            </option>
            {AUDIENCE_GROUPS.map((g) => (
              <option key={g.value} value={g.value} className="bg-navy-950">
                {g.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls}>KPI principal</label>
          <select
            value={kpiPrincipal}
            onChange={(e) => setKpiPrincipal(e.target.value)}
            className={inputCls}
          >
            <option value="" className="bg-navy-950">
              —
            </option>
            {KPI_OPTIONS.map((k) => (
              <option key={k} value={k} className="bg-navy-950">
                {k}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelCls}>Verba diária (R$)</label>
          <CurrencyInput value={dailyBudget} onChange={setDailyBudget} />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls}>Início</label>
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className={inputCls}
          />
        </div>
        <div>
          <label className={labelCls}>Fim</label>
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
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

      <label className="inline-flex items-center gap-2 text-sm text-navy-100/80">
        <input
          type="checkbox"
          checked={active}
          onChange={(e) => setActive(e.target.checked)}
          className="rounded border-white/20 bg-navy-950/60"
        />
        Campanha ativa
      </label>

      {error && (
        <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-400">
          {error}
        </p>
      )}

      <div className="flex justify-end gap-3 pt-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg px-4 py-2 text-sm font-medium text-navy-100/60 transition-colors hover:text-white"
        >
          Cancelar
        </button>
        <button
          type="submit"
          disabled={saving}
          className="rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-5 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-50"
        >
          {saving ? "Salvando…" : isEdit ? "Salvar" : "Criar campanha"}
        </button>
      </div>
    </form>
  );
}
