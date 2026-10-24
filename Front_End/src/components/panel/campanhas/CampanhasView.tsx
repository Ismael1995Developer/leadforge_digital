"use client";

import { useEffect, useState } from "react";
import {
  Megaphone,
  LayoutDashboard,
  Table2,
  CalendarDays,
  FileText,
  HeartPulse,
  BarChart3,
} from "lucide-react";
import { MONTHS } from "@backend/lib/campanhas/constants";
import { DashboardTrafego } from "./DashboardTrafego";
import { CampanhasTabela } from "./CampanhasTabela";
import { DiarioView } from "./DiarioView";
import { RelatorioView } from "./RelatorioView";
import { MonitoramentoView } from "./MonitoramentoView";
import { AnalyticsView } from "./AnalyticsView";
import { PanelPage } from "@frontend/components/panel/PanelPage";

interface ClientOption {
  id: string;
  companyName: string;
}

type View =
  | "resumo"
  | "campanhas"
  | "analytics"
  | "diario"
  | "relatorio"
  | "monitoramento";

const now = new Date();
const YEARS = [now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1];

const selectCls =
  "rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";

export function CampanhasView() {
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [clientId, setClientId] = useState("");
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [view, setView] = useState<View>("resumo");
  const [selectedCampaignId, setSelectedCampaignId] = useState<string | null>(
    null,
  );
  const [refreshKey, setRefreshKey] = useState(0);
  const bump = () => setRefreshKey((k) => k + 1);

  useEffect(() => {
    fetch("/api/painel/clientes?all=1")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.clients) {
          const list: ClientOption[] = j.clients.map((c: ClientOption) => ({
            id: c.id,
            companyName: c.companyName,
          }));
          setClients(list);
          if (list.length && !clientId) setClientId(list[0].id);
        }
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const tabs: { id: View; label: string; icon: React.ElementType }[] = [
    { id: "resumo", label: "Dashboard", icon: LayoutDashboard },
    { id: "campanhas", label: "Campanhas", icon: Table2 },
    { id: "analytics", label: "Analytics", icon: BarChart3 },
    { id: "diario", label: "Diário", icon: CalendarDays },
    { id: "relatorio", label: "Relatório", icon: FileText },
    { id: "monitoramento", label: "Monitoramento", icon: HeartPulse },
  ];

  return (
    <PanelPage>
      <div className="print-hide mb-6 flex flex-wrap items-center gap-3">
        <Megaphone className="h-6 w-6 text-orange-400" />
        <h1 className="text-2xl font-bold text-white">Gestão de Tráfego</h1>
      </div>

      {/* Filtros: cliente + período */}
      <div className="print-hide mb-6 flex flex-wrap items-end gap-3">
        <div>
          <label className="mb-1 block text-xs font-medium text-navy-100/60">
            Cliente
          </label>
          <select
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            className={`${selectCls} min-w-[220px]`}
          >
            {clients.length === 0 && <option value="">Sem clientes</option>}
            {clients.map((c) => (
              <option key={c.id} value={c.id} className="bg-navy-950">
                {c.companyName}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-navy-100/60">
            Mês
          </label>
          <select
            value={month}
            onChange={(e) => setMonth(Number(e.target.value))}
            className={selectCls}
          >
            {MONTHS.map((m) => (
              <option key={m.value} value={m.value} className="bg-navy-950">
                {m.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-navy-100/60">
            Ano
          </label>
          <select
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
            className={selectCls}
          >
            {YEARS.map((y) => (
              <option key={y} value={y} className="bg-navy-950">
                {y}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Tabs */}
      <div className="print-hide mb-6 flex flex-wrap gap-1 rounded-xl border border-white/10 bg-white/5 p-1">
        {tabs.map((t) => {
          const Icon = t.icon;
          const activeTab = view === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setView(t.id)}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
                activeTab
                  ? "bg-gradient-to-r from-orange-500 to-orange-400 text-white shadow"
                  : "text-navy-100/60 hover:bg-white/5 hover:text-white"
              }`}
            >
              <Icon className="h-4 w-4" />
              {t.label}
            </button>
          );
        })}
      </div>

      {!clientId ? (
        <div className="rounded-xl border border-dashed border-white/10 p-8 text-center text-sm text-navy-100/40">
          Cadastre um cliente para começar a controlar campanhas.
        </div>
      ) : view === "resumo" ? (
        <DashboardTrafego
          clientId={clientId}
          year={year}
          month={month}
          refreshKey={refreshKey}
          onChanged={bump}
        />
      ) : view === "relatorio" ? (
        <RelatorioView
          clientId={clientId}
          year={year}
          month={month}
          refreshKey={refreshKey}
        />
      ) : view === "monitoramento" ? (
        <MonitoramentoView clientId={clientId} refreshKey={refreshKey} />
      ) : view === "analytics" ? (
        <AnalyticsView
          clientId={clientId}
          year={year}
          month={month}
          refreshKey={refreshKey}
        />
      ) : view === "campanhas" ? (
        <CampanhasTabela
          clientId={clientId}
          year={year}
          month={month}
          refreshKey={refreshKey}
          onChanged={bump}
          onOpenDiario={(id) => {
            setSelectedCampaignId(id);
            setView("diario");
          }}
        />
      ) : (
        <DiarioView
          clientId={clientId}
          year={year}
          month={month}
          refreshKey={refreshKey}
          selectedCampaignId={selectedCampaignId}
          setSelectedCampaignId={setSelectedCampaignId}
          onChanged={bump}
        />
      )}
    </PanelPage>
  );
}
