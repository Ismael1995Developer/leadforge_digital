"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { History } from "lucide-react";
import type { ProposalVersionDTO } from "@backend/lib/propostas/types";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

/**
 * Histórico global de versões de propostas (§24, tela 15). Read-only. Cada
 * mudança relevante numa proposta grava uma versão congelada.
 */
export function HistoricoVersoesSettings() {
  const [versions, setVersions] = useState<ProposalVersionDTO[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/painel/propostas/versoes")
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
        Nenhuma versão registrada ainda. As versões aparecem aqui conforme as
        propostas são criadas e editadas.
      </div>
    );
  }

  return (
    <div className="overflow-x-auto rounded-2xl border border-white/10">
      <table className="w-full min-w-[640px] text-left text-sm">
        <thead className="bg-white/5 text-xs uppercase tracking-wide text-navy-100/50">
          <tr>
            <th className="px-4 py-2.5">Proposta</th>
            <th className="px-4 py-2.5 text-center">Versão</th>
            <th className="px-4 py-2.5 text-right">Total</th>
            <th className="px-4 py-2.5">Status</th>
            <th className="px-4 py-2.5">Data</th>
            <th className="px-4 py-2.5"></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-white/5">
          {versions.map((v) => (
            <tr key={v.id} className="hover:bg-white/5">
              <td className="px-4 py-2.5 font-medium text-white">
                {v.proposalTitle ?? v.snapshot.title}
              </td>
              <td className="px-4 py-2.5 text-center text-navy-100/60">
                v{v.version}
              </td>
              <td className="px-4 py-2.5 text-right text-navy-100/70">
                {brl.format(v.snapshot.total)}
              </td>
              <td className="px-4 py-2.5 text-navy-100/60">
                {v.snapshot.status}
              </td>
              <td className="px-4 py-2.5 text-navy-100/60">
                {new Date(v.createdAt).toLocaleString("pt-BR")}
              </td>
              <td className="px-4 py-2.5 text-right">
                <Link
                  href={`/dashboard/propostas/${v.proposalId}`}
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
