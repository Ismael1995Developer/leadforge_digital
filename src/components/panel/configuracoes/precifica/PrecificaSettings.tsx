"use client";

import { useState } from "react";
import {
  SlidersHorizontal,
  Layers3,
  CreditCard,
  Gauge,
  Timer,
  FolderTree,
} from "lucide-react";
import { ParametrosTab } from "./ParametrosTab";
import { AreasTecnicasTab } from "./AreasTecnicasTab";
import { FormasPagamentoTab } from "./FormasPagamentoTab";
import { ComplexidadeTab } from "./ComplexidadeTab";
import { SlaTab } from "./SlaTab";
import { CategoriasServicoTab } from "./CategoriasServicoTab";

type Tab =
  | "parametros"
  | "areas"
  | "pagamento"
  | "complexidade"
  | "sla"
  | "categorias";

const TABS: { id: Tab; label: string; icon: React.ElementType }[] = [
  { id: "parametros", label: "Parâmetros", icon: SlidersHorizontal },
  { id: "areas", label: "Áreas técnicas", icon: Layers3 },
  { id: "pagamento", label: "Formas de pagamento", icon: CreditCard },
  { id: "complexidade", label: "Complexidade", icon: Gauge },
  { id: "sla", label: "SLA", icon: Timer },
  { id: "categorias", label: "Categorias de serviço", icon: FolderTree },
];

/**
 * Área de Precificação nas Configurações (Fase 1 — fundação financeira).
 * Parâmetros globais + custo/hora, áreas técnicas e formas de pagamento. As
 * despesas operacionais NÃO têm cadastro aqui — são lançadas no Financeiro
 * (contas a pagar recorrentes) e o custo/hora as lê automaticamente, pra não
 * duplicar o lançamento em dois lugares. Ver memory leadforge-precifica.
 */
export function PrecificaSettings() {
  const [tab, setTab] = useState<Tab>("parametros");

  return (
    <div className="rounded-2xl border border-white/10 bg-white/5 p-4 sm:p-5">
      <div className="mb-5 flex flex-wrap gap-1 rounded-xl border border-white/10 bg-navy-950/40 p-1">
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                active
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

      {tab === "parametros" ? (
        <ParametrosTab />
      ) : tab === "areas" ? (
        <AreasTecnicasTab />
      ) : tab === "pagamento" ? (
        <FormasPagamentoTab />
      ) : tab === "complexidade" ? (
        <ComplexidadeTab />
      ) : tab === "sla" ? (
        <SlaTab />
      ) : (
        <CategoriasServicoTab />
      )}
    </div>
  );
}
