"use client";

import { useCallback, useEffect, useState, useRef } from "react";
import { useRouter } from "next/navigation";
import { FileText, Plus } from "lucide-react";
import { Modal } from "@frontend/components/panel/Modal";
import { PropostaForm } from "./PropostaForm";
import {
  PROPOSAL_STATUS_LABELS,
  type ProposalDTO,
  type ProposalPanelDTO,
} from "@backend/lib/propostas/types";
import { deriveCanonicalProposal } from "@backend/lib/propostas/proposal-selection";
import type { SpaceConfig } from "@backend/lib/spaces/config";
import type { ComercialTabStat } from "@backend/lib/comercial/types";
import { fmtDate } from "@backend/lib/financeiro/format";
import { PanelPage } from "@frontend/components/panel/PanelPage";
import { BillingStatusBadges } from "./BillingStatusBadges";
import { PanelSkeleton } from "@frontend/components/panel/shared/PanelSkeleton";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

const NEGATIVE_TERMINAL_STATUSES = new Set([
  "REJECTED",
  "EXPIRED",
  "CANCELLED",
]);

/**
 * "Valor total" do KPI da lista (PR 6) — nunca soma alternativas do mesmo
 * Deal. Exclui rejeitadas/expiradas/canceladas; das que sobram, propostas
 * vinculadas a um Deal só contam pelo total da canônica/atual desse Deal
 * (`deriveCanonicalProposal`) — propostas avulsas (sem `dealId`) continuam
 * contando individualmente, já que não têm "irmãs" pra disputar o valor.
 */
function commercialTotal(proposals: ProposalDTO[]): number {
  const byDeal = new Map<string, ProposalDTO[]>();
  let avulsasTotal = 0;
  for (const p of proposals) {
    if (NEGATIVE_TERMINAL_STATUSES.has(p.status)) continue;
    if (p.dealId) {
      const group = byDeal.get(p.dealId) ?? [];
      group.push(p);
      byDeal.set(p.dealId, group);
    } else {
      avulsasTotal += p.total;
    }
  }
  let dealsTotal = 0;
  for (const group of byDeal.values()) {
    const canonical = deriveCanonicalProposal(group).proposal;
    if (canonical) dealsTotal += canonical.total;
  }
  return avulsasTotal + dealsTotal;
}

const STATUS_CLS: Record<string, string> = {
  DRAFT: "bg-white/10 text-navy-100/60",
  SENT: "bg-cyan-500/15 text-cyan-300",
  ACCEPTED: "bg-emerald-500/15 text-emerald-300",
  REJECTED: "bg-red-500/15 text-red-300",
  EXPIRED: "bg-amber-500/15 text-amber-300",
};

export function PropostasList({
  space,
  embedded = false,
  onStatsChange,
}: {
  space: SpaceConfig;
  /** Sem ícone/título/padding de página própria — usado dentro da aba
   *  Comercial, que já tem seu próprio cabeçalho e espaçamento. */
  embedded?: boolean;
  /** Reporta os números pro cabeçalho da aba Comercial (ver Comercial.tsx). */
  onStatsChange?: (stats: ComercialTabStat[]) => void;
}) {
  const router = useRouter();
  const [proposals, setProposals] = useState<ProposalPanelDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const firstLoad = useRef(true);
  const [showForm, setShowForm] = useState(false);

  const fetchProposals = useCallback(async () => {
    if (firstLoad.current) {
      setLoading(true);
      firstLoad.current = false;
    }
    try {
      const res = await fetch("/api/painel/propostas");
      if (res.ok) {
        const j = await res.json();
        setProposals(j.proposals ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchProposals();
  }, [fetchProposals]);

  useEffect(() => {
    if (loading) return;
    const accepted = proposals.filter((p) => p.status === "ACCEPTED").length;
    const total = commercialTotal(proposals);
    onStatsChange?.([
      { label: "Propostas", value: String(proposals.length) },
      { label: "Aceitas", value: String(accepted) },
      { label: "Valor total", value: brl.format(total) },
    ]);
  }, [proposals, loading, onStatsChange]);

  const body = (
    <>
      <div
        className={`mb-6 flex items-center ${embedded ? "justify-end" : "justify-between"}`}
      >
        {!embedded && (
          <div className="flex items-center gap-3">
            <FileText className={`h-6 w-6 ${space.accent.text}`} />
            <h1 className="text-2xl font-bold text-white">Propostas</h1>
          </div>
        )}
        <button
          type="button"
          onClick={() => setShowForm(true)}
          className={`inline-flex items-center gap-2 rounded-lg bg-gradient-to-r ${space.accent.badge} px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]`}
        >
          <Plus className="h-4 w-4" />
          Nova proposta
        </button>
      </div>

      <div className="overflow-hidden rounded-xl border border-white/10">
        {loading ? (
          <div className="p-3">
            <PanelSkeleton variant="table" label="Carregando propostas" />
          </div>
        ) : proposals.length === 0 ? (
          <div className="p-12 text-center">
            <FileText className="mx-auto mb-3 h-10 w-10 text-navy-100/20" />
            <p className="text-sm text-navy-100/50">
              Nenhuma proposta ainda. Gere a primeira!
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="border-b border-white/10 bg-white/5 text-xs uppercase tracking-wider text-navy-100/40">
                <tr>
                  <th className="px-4 py-3 font-medium">Proposta</th>
                  <th className="px-4 py-3 font-medium">Cliente</th>
                  <th className="px-4 py-3 font-medium">Total</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {proposals.map((p) => (
                  <tr
                    key={p.id}
                    onClick={() => router.push(`/dashboard/propostas/${p.id}`)}
                    className="cursor-pointer border-b border-white/5 transition-colors hover:bg-white/5"
                  >
                    <td className="px-4 py-3 font-medium text-white">
                      {p.title}
                    </td>
                    <td className="px-4 py-3 text-navy-100/60">
                      {p.clientName || "—"}
                    </td>
                    <td className="px-4 py-3 text-navy-100/60">
                      {brl.format(p.total)}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] ${STATUS_CLS[p.status]}`}
                      >
                        {PROPOSAL_STATUS_LABELS[p.status]}
                      </span>
                      <BillingStatusBadges billingStatus={p.billingStatus} />
                      {p.status === "EXPIRED" && p.validUntil && (
                        <span className="mt-1 block text-[11px] text-navy-100/40">
                          Válida até {fmtDate(p.validUntil)}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showForm && (
        <Modal title="Nova proposta" onClose={() => setShowForm(false)}>
          <PropostaForm
            onCancel={() => setShowForm(false)}
            onSuccess={(p) => {
              setShowForm(false);
              router.push(`/dashboard/propostas/${p.id}`);
            }}
          />
        </Modal>
      )}
    </>
  );

  if (embedded) return body;
  return <PanelPage>{body}</PanelPage>;
}
