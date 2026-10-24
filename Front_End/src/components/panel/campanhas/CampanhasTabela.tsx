"use client";

import { useCallback, useEffect, useState, useRef } from "react";
import {
  Plus,
  Pencil,
  Trash2,
  CalendarDays,
  Send,
  CheckCircle2,
  PauseCircle,
  Loader2,
} from "lucide-react";
import { Modal } from "@frontend/components/panel/Modal";
import { CampanhaForm } from "./CampanhaForm";
import {
  AD_PLATFORM_LABELS,
  audienceGroupLabel,
} from "@backend/lib/campanhas/constants";
import { brl, int, pct } from "@backend/lib/campanhas/format";
import {
  CAMPAIGN_LIFECYCLE_LABELS,
  type AdCampaignDTO,
  type CampaignLifecycle,
} from "@backend/lib/campanhas/types";

const LIFECYCLE_STYLE: Record<CampaignLifecycle, string> = {
  DRAFT: "bg-white/10 text-navy-100/60",
  PENDING_APPROVAL: "bg-amber-500/15 text-amber-300",
  ACTIVE: "bg-emerald-500/15 text-emerald-300",
  PAUSED: "bg-white/10 text-navy-100/50",
  ARCHIVED: "bg-white/10 text-navy-100/40",
};

interface Props {
  clientId: string;
  year: number;
  month: number;
  refreshKey: number;
  onChanged: () => void;
  onOpenDiario: (campaignId: string) => void;
}

export function CampanhasTabela({
  clientId,
  year,
  month,
  refreshKey,
  onChanged,
  onOpenDiario,
}: Props) {
  const [rows, setRows] = useState<AdCampaignDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const firstLoad = useRef(true);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<AdCampaignDTO | null>(null);
  const [cicloBusy, setCicloBusy] = useState<string | null>(null);
  const [cicloMsg, setCicloMsg] = useState<string | null>(null);

  const load = useCallback(() => {
    if (firstLoad.current) {
      setLoading(true);
      firstLoad.current = false;
    }
    fetch(
      `/api/painel/campanhas?clientId=${clientId}&year=${year}&month=${month}`,
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setRows(j?.campaigns ?? []))
      .finally(() => setLoading(false));
  }, [clientId, year, month]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  async function remove(c: AdCampaignDTO) {
    if (!confirm(`Excluir a campanha "${c.name}"?`)) return;
    await fetch(`/api/painel/campanhas/${c.id}`, { method: "DELETE" });
    load();
    onChanged();
  }

  const afterSave = () => {
    setCreating(false);
    setEditing(null);
    load();
    onChanged();
  };

  async function ciclo(
    c: AdCampaignDTO,
    action: "submeter" | "aprovar" | "pausar",
  ) {
    setCicloBusy(c.id);
    setCicloMsg(null);
    try {
      const res = await fetch(`/api/painel/campanhas/${c.id}/ciclo`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCicloMsg(json?.error || "Não foi possível concluir a ação.");
        return;
      }
      if (action !== "pausar" && (json.triggered ?? 0) === 0) {
        setCicloMsg(
          `Ação registrada, mas nenhuma automação "${
            action === "submeter" ? "campaign-create" : "campaign-activate"
          }" está configurada no N8N ainda.`,
        );
      }
      load();
      onChanged();
    } finally {
      setCicloBusy(null);
    }
  }

  return (
    <div>
      <div className="mb-4 flex justify-end">
        <button
          type="button"
          onClick={() => setCreating(true)}
          className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]"
        >
          <Plus className="h-4 w-4" />
          Nova campanha
        </button>
      </div>

      {cicloMsg && (
        <div className="mb-4 flex items-start justify-between gap-3 rounded-xl border border-amber-500/25 bg-amber-500/10 p-3 text-sm text-amber-200">
          <span>{cicloMsg}</span>
          <button
            type="button"
            onClick={() => setCicloMsg(null)}
            className="shrink-0 text-amber-200/60 hover:text-amber-100"
          >
            ✕
          </button>
        </div>
      )}

      {loading ? (
        <p className="text-sm text-navy-100/40">Carregando campanhas…</p>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-white/10 p-8 text-center text-sm text-navy-100/40">
          Nenhuma campanha neste mês. Clique em “Nova campanha”.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-white/10">
          <table className="w-full min-w-[860px] text-left text-sm">
            <thead className="bg-white/5 text-xs uppercase tracking-wide text-navy-100/50">
              <tr>
                <th className="px-3 py-2.5">Plataforma</th>
                <th className="px-3 py-2.5">Campanha</th>
                <th className="px-3 py-2.5">Tipo</th>
                <th className="px-3 py-2.5 text-right">Verba/dia</th>
                <th className="px-3 py-2.5 text-right">Gasto mês</th>
                <th className="px-3 py-2.5 text-right">% usada</th>
                <th className="px-3 py-2.5 text-right">Conv.</th>
                <th className="px-3 py-2.5">KPI</th>
                <th className="px-3 py-2.5">Automação</th>
                <th className="px-3 py-2.5 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {rows.map((c) => (
                <tr key={c.id} className="hover:bg-white/5">
                  <td className="px-3 py-2.5">
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        c.platform === "FACEBOOK"
                          ? "bg-blue-500/15 text-blue-300"
                          : "bg-emerald-500/15 text-emerald-300"
                      }`}
                    >
                      {AD_PLATFORM_LABELS[c.platform]}
                    </span>
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="font-medium text-white">{c.name}</div>
                    <div className="text-[11px] text-navy-100/40">
                      {!c.active && "inativa · "}
                      {c.audienceGroup
                        ? audienceGroupLabel(c.audienceGroup)
                        : ""}
                      {c.audienceGroup && c.objective ? " · " : ""}
                      {c.objective || ""}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-navy-100/70">
                    {c.campaignType ?? "—"}
                  </td>
                  <td className="px-3 py-2.5 text-right text-navy-100/70">
                    {brl(c.dailyBudget)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-medium text-orange-300">
                    {brl(c.totals?.spend ?? 0)}
                  </td>
                  <td className="px-3 py-2.5 text-right text-navy-100/70">
                    {pct(c.budgetUsedPct)}
                  </td>
                  <td className="px-3 py-2.5 text-right text-navy-100/70">
                    {int(c.totals?.conversions ?? 0)}
                  </td>
                  <td className="px-3 py-2.5 text-navy-100/70">
                    {c.kpiPrincipal ?? "—"}
                  </td>
                  <td className="px-3 py-2.5">
                    {c.lifecycle ? (
                      <div className="flex flex-col items-start gap-1">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${LIFECYCLE_STYLE[c.lifecycle]}`}
                        >
                          {CAMPAIGN_LIFECYCLE_LABELS[c.lifecycle]}
                        </span>
                        {cicloBusy === c.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-navy-100/50" />
                        ) : c.lifecycle === "PENDING_APPROVAL" ? (
                          <button
                            type="button"
                            onClick={() => ciclo(c, "aprovar")}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-300 hover:underline"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Aprovar e ativar
                          </button>
                        ) : c.lifecycle === "ACTIVE" ? (
                          <button
                            type="button"
                            onClick={() => ciclo(c, "pausar")}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-300 hover:underline"
                          >
                            <PauseCircle className="h-3.5 w-3.5" />
                            Pausar
                          </button>
                        ) : c.lifecycle === "PAUSED" ? (
                          <button
                            type="button"
                            onClick={() => ciclo(c, "aprovar")}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-300 hover:underline"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Reativar
                          </button>
                        ) : null}
                        {c.lifecycleError && (
                          <span className="text-[11px] text-red-400">
                            {c.lifecycleError}
                          </span>
                        )}
                      </div>
                    ) : cicloBusy === c.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-navy-100/50" />
                    ) : (
                      <button
                        type="button"
                        onClick={() => ciclo(c, "submeter")}
                        title="Criar no N8N (sempre pausada)"
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-cyan-300 hover:underline"
                      >
                        <Send className="h-3.5 w-3.5" />
                        Enviar p/ automação
                      </button>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex items-center justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => onOpenDiario(c.id)}
                        title="Diário"
                        className="rounded-lg p-1.5 text-cyan-300 transition-colors hover:bg-white/5"
                      >
                        <CalendarDays className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditing(c)}
                        title="Editar"
                        className="rounded-lg p-1.5 text-navy-100/60 transition-colors hover:bg-white/5 hover:text-white"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => remove(c)}
                        title="Excluir"
                        className="rounded-lg p-1.5 text-red-300/70 transition-colors hover:bg-white/5 hover:text-red-300"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {creating && (
        <Modal title="Nova campanha" onClose={() => setCreating(false)}>
          <CampanhaForm
            clientId={clientId}
            year={year}
            month={month}
            onSuccess={afterSave}
            onCancel={() => setCreating(false)}
          />
        </Modal>
      )}
      {editing && (
        <Modal title="Editar campanha" onClose={() => setEditing(null)}>
          <CampanhaForm
            clientId={clientId}
            year={year}
            month={month}
            initial={editing}
            onSuccess={afterSave}
            onCancel={() => setEditing(null)}
          />
        </Modal>
      )}
    </div>
  );
}
