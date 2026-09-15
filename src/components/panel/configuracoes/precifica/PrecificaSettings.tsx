"use client";

import { useState } from "react";
import {
  SlidersHorizontal,
  Timer,
  Blocks,
  CloudCog,
  Headset,
} from "lucide-react";
import { ParametrosTab } from "./ParametrosTab";
import { SlaTab } from "./SlaTab";
import { ModelosComponenteTab } from "./ModelosComponenteTab";
import { ExternalAddonsTab } from "./ExternalAddonsTab";
import { OperacaoTab } from "./OperacaoTab";

type Tab =
  | "parametros"
  | "sla"
  | "componentes"
  | "custos-externos"
  | "operacao";

const TABS: { id: Tab; label: string; icon: React.ElementType }[] = [
  { id: "parametros", label: "Parâmetros", icon: SlidersHorizontal },
  { id: "sla", label: "SLA", icon: Timer },
  { id: "componentes", label: "Modelos de componente", icon: Blocks },
  { id: "custos-externos", label: "Custos externos", icon: CloudCog },
  // Separada de "Parâmetros" de propósito: lá se compõe preço, aqui se define
  // como a operação roda (triagem, planejamento, garantia).
  { id: "operacao", label: "Chamados e Projetos", icon: Headset },
];

/**
 * Área de Precificação nas Configurações.
 * Parâmetros globais + custo/hora, perfis de SLA e modelos de componente.
 * Áreas técnicas, complexidade e categorias de serviço são constantes fixas
 * (selecionadas no serviço). Formas de pagamento vêm do Mercado Pago no checkout.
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
      ) : tab === "sla" ? (
        <SlaTab />
      ) : tab === "componentes" ? (
        <ModelosComponenteTab />
      ) : tab === "custos-externos" ? (
        <ExternalAddonsTab />
      ) : (
        <OperacaoTab />
      )}
    </div>
  );
}
