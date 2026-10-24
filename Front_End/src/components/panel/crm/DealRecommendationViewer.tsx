"use client";

import { useEffect, useState } from "react";
import { Loader2, RefreshCw, AlertTriangle, Sparkles } from "lucide-react";
import { TECHNICAL_AREAS } from "@backend/lib/precifica/areas-tecnicas";
import type { RecommendationEntry } from "@backend/lib/precifica/recomendacao";
import type { NeedSignal } from "@backend/lib/crm/necessidades";

interface DealRecommendation {
  entries: RecommendationEntry[];
  reducedAlternative: RecommendationEntry | null;
  technicalAreaIds: string[];
  signals: NeedSignal[];
  budgetMonthly: number | null;
}

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

function areaName(id: string): string {
  return TECHNICAL_AREAS.find((a) => a.id === id)?.name ?? id;
}

/**
 * Necessidades detectadas do onboarding + recomendação de serviços/combos
 * por regras (§12). Sempre re-extrai antes de exibir, pra refletir eventual
 * atualização no diagnóstico.
 */
export function DealRecommendationViewer({ dealId }: { dealId: string }) {
  const [data, setData] = useState<DealRecommendation | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    setLoading(true);
    setError(null);
    fetch(`/api/painel/crm/${dealId}/necessidades`, { method: "POST" })
      .then((r) => {
        if (!r.ok) throw new Error();
        return fetch(`/api/painel/crm/${dealId}/recomendacao`);
      })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setData(j?.recommendation ?? null))
      .catch(() =>
        setError(
          "Não foi possível extrair as necessidades (verifique se há um diagnóstico preenchido).",
        ),
      )
      .finally(() => setLoading(false));
  };

  useEffect(load, [dealId]);

  if (loading) {
    return (
      <div className="flex justify-center py-8">
        <Loader2 className="h-5 w-5 animate-spin text-navy-100/30" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <p className="py-4 text-center text-xs text-navy-100/30">
        {error ?? "Recomendação não disponível."}
      </p>
    );
  }

  return (
    <div className="max-h-[65vh] space-y-4 overflow-y-auto pr-1">
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium text-navy-100/50">
          Orçamento mensal:{" "}
          <span className="text-white">
            {data.budgetMonthly != null
              ? brl.format(data.budgetMonthly)
              : "não informado"}
          </span>
        </p>
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-2.5 py-1 text-[11px] text-navy-100/60 transition-colors hover:bg-white/5 hover:text-white"
        >
          <RefreshCw className="h-3 w-3" />
          Re-extrair
        </button>
      </div>

      <div>
        <p className="mb-1.5 text-xs font-medium text-navy-100/50">
          Necessidades detectadas
        </p>
        {data.signals.length === 0 ? (
          <p className="text-xs text-navy-100/30">
            Nenhum sinal detectado no diagnóstico preenchido.
          </p>
        ) : (
          <div className="space-y-1">
            {data.signals.map((s, i) => (
              <div
                key={i}
                className="flex items-center gap-2 rounded-lg border border-white/5 bg-white/5 px-3 py-1.5 text-xs"
              >
                <span className="rounded bg-orange-500/15 px-1.5 py-0.5 font-medium text-orange-300">
                  {areaName(s.areaId)}
                </span>
                <span className="text-navy-100/50">{s.reason}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div>
        <p className="mb-1.5 text-xs font-medium text-navy-100/50">
          Recomendações do catálogo
        </p>
        {data.entries.length === 0 ? (
          <p className="text-xs text-navy-100/30">
            Nenhum serviço ou combo compatível com as necessidades detectadas.
          </p>
        ) : (
          <div className="space-y-2">
            {data.entries.map((e) => (
              <div
                key={e.item.id}
                className={`rounded-lg border p-3 ${
                  e.overBudget
                    ? "border-amber-500/30 bg-amber-500/5"
                    : "border-white/10 bg-white/5"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-medium text-white">
                    {e.item.name}{" "}
                    <span className="text-[11px] font-normal text-navy-100/40">
                      ({e.item.kind === "combo" ? "combo" : "serviço"})
                    </span>
                  </p>
                  <span className="shrink-0 text-xs font-semibold text-orange-300">
                    {e.compatibilityPct}% compatível
                  </span>
                </div>
                <p className="mt-1 text-xs text-navy-100/50">
                  {e.item.idealPrice != null
                    ? brl.format(e.item.idealPrice)
                    : "preço sob consulta"}
                  {e.overBudget && (
                    <span className="ml-2 inline-flex items-center gap-1 text-amber-300">
                      <AlertTriangle className="h-3 w-3" />
                      acima do orçamento
                    </span>
                  )}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>

      {data.reducedAlternative && (
        <div className="flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
          <Sparkles className="h-3.5 w-3.5 shrink-0 translate-y-0.5" />
          <span>
            Alternativa dentro do orçamento:{" "}
            <b>{data.reducedAlternative.item.name}</b> (
            {brl.format(data.reducedAlternative.item.idealPrice ?? 0)})
          </span>
        </div>
      )}
    </div>
  );
}
