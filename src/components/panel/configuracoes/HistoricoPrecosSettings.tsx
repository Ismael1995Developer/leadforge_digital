"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { History } from "lucide-react";
import type { ServicePriceVersionDTO } from "@/lib/precifica/catalogo-types";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

const REASON_LABELS: Record<string, string> = {
  manual: "Manual",
  "recalculo-automatico": "Recálculo automático",
};

/**
 * Histórico global de versões de preço de serviço (§8-10). Read-only. Cada
 * mudança real de min/ideal/premium (manual ou pelo recálculo automático)
 * grava uma versão congelada; propostas/contratos já emitidos não são
 * afetados.
 */
export function HistoricoPrecosSettings() {
  const [versions, setVersions] = useState<ServicePriceVersionDTO[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/painel/precifica/historico-precos")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j?.versions && setVersions(j.versions))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return <p className="text-sm text-navy-100/40">Carregando histórico…</p>;
  }
  if (versions.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-white/10 p-8 text-center text-sm text-navy-100/40">
        Nenhuma versão registrada ainda. As versões aparecem aqui conforme os
        serviços são criados, editados ou recalculados.
      </div>
    );
  }

  return (
    <div className="overflow-x-auto rounded-2xl border border-white/10">
      <table className="w-full min-w-[720px] text-left text-sm">
        <thead className="bg-white/5 text-xs uppercase tracking-wide text-navy-100/50">
          <tr>
            <th className="px-4 py-2.5">Serviço</th>
            <th className="px-4 py-2.5 text-center">Versão</th>
            <th className="px-4 py-2.5 text-right">Mín.</th>
            <th className="px-4 py-2.5 text-right">Ideal</th>
            <th className="px-4 py-2.5 text-right">Premium</th>
            <th className="px-4 py-2.5">Motivo</th>
            <th className="px-4 py-2.5">Data</th>
            <th className="px-4 py-2.5"></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-white/5">
          {versions.map((v) => (
            <tr key={v.id} className="hover:bg-white/5">
              <td className="px-4 py-2.5 font-medium text-white">
                {v.serviceName ?? "—"}
              </td>
              <td className="px-4 py-2.5 text-center text-navy-100/60">
                v{v.version}
              </td>
              <td className="px-4 py-2.5 text-right text-navy-100/70">
                {brl.format(v.minPrice)}
              </td>
              <td className="px-4 py-2.5 text-right text-navy-100/70">
                {brl.format(v.idealPrice)}
              </td>
              <td className="px-4 py-2.5 text-right text-navy-100/70">
                {brl.format(v.premiumPrice)}
              </td>
              <td className="px-4 py-2.5 text-navy-100/60">
                {REASON_LABELS[v.reason] ?? v.reason}
              </td>
              <td className="px-4 py-2.5 text-navy-100/60">
                {new Date(v.createdAt).toLocaleString("pt-BR")}
              </td>
              <td className="px-4 py-2.5 text-right">
                <Link
                  href="/dashboard/comercial"
                  className="inline-flex items-center gap-1 text-xs text-orange-300 hover:underline"
                >
                  <History className="h-3.5 w-3.5" /> Abrir
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
