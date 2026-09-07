"use client";

import { useState } from "react";
import { ClientResumoSection } from "./ClientResumoSection";
import { ClientNegociosSection } from "./ClientNegociosSection";
import { ClientPropostasSection } from "./ClientPropostasSection";
import { ClientContratosSection } from "./ClientContratosSection";
import { ClientFinanceiroSection } from "./ClientFinanceiroSection";

type SubTab = "resumo" | "negocios" | "propostas" | "contratos" | "financeiro";

const SUB_TABS: { id: SubTab; label: string }[] = [
  { id: "resumo", label: "Resumo" },
  { id: "negocios", label: "Negócios" },
  { id: "propostas", label: "Propostas" },
  { id: "contratos", label: "Contratos" },
  { id: "financeiro", label: "Financeiro" },
];

/**
 * Área Comercial da ficha do Client (PR13) — navegação simples (não mais
 * uma barra de tabs) por baixo da tab "Comercial" já existente. Resumo é o
 * landing; as demais sub-seções carregam lazy na primeira abertura e ficam
 * montadas (escondidas via CSS) depois disso, evitando refetch ao
 * alternar — mesmo princípio da tab de nível superior em `ClienteDetail`.
 */
export function ClientComercialTab({ clientId }: { clientId: string }) {
  const [subTab, setSubTab] = useState<SubTab>("resumo");
  const [opened, setOpened] = useState<Set<SubTab>>(new Set(["resumo"]));

  const goTo = (t: SubTab) => {
    setSubTab(t);
    setOpened((prev) => (prev.has(t) ? prev : new Set(prev).add(t)));
  };

  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-1.5">
        {SUB_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => goTo(t.id)}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
              subTab === t.id
                ? "bg-cyan-500/15 text-cyan-300"
                : "text-navy-100/50 hover:bg-white/5 hover:text-white"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {opened.has("resumo") && (
        <div className={subTab === "resumo" ? "" : "hidden"}>
          <ClientResumoSection clientId={clientId} />
        </div>
      )}
      {opened.has("negocios") && (
        <div className={subTab === "negocios" ? "" : "hidden"}>
          <ClientNegociosSection clientId={clientId} />
        </div>
      )}
      {opened.has("propostas") && (
        <div className={subTab === "propostas" ? "" : "hidden"}>
          <ClientPropostasSection clientId={clientId} />
        </div>
      )}
      {opened.has("contratos") && (
        <div className={subTab === "contratos" ? "" : "hidden"}>
          <ClientContratosSection clientId={clientId} />
        </div>
      )}
      {opened.has("financeiro") && (
        <div className={subTab === "financeiro" ? "" : "hidden"}>
          <ClientFinanceiroSection clientId={clientId} />
        </div>
      )}
    </div>
  );
}
