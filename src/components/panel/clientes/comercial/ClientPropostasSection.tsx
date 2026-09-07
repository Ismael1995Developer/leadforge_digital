"use client";

import { useState } from "react";
import Link from "next/link";
import type {
  ClientProposalSummaryDTO,
  PaginatedResult,
} from "@/lib/clientes/comercial.types";
import { PROPOSAL_STATUS_LABELS } from "@/lib/propostas/types";
import { brl } from "@/lib/financeiro/format";
import { useComercialSection } from "./useComercialSection";
import { Pager } from "./Pager";

export function ClientPropostasSection({ clientId }: { clientId: string }) {
  const [page, setPage] = useState(1);
  const { data, loading, error } = useComercialSection<
    PaginatedResult<ClientProposalSummaryDTO>
  >(clientId, "proposals", page);

  if (loading && !data) {
    return <p className="text-sm text-navy-100/40">Carregando propostas...</p>;
  }
  if (error) return <p className="text-sm text-red-400">{error}</p>;
  if (!data) return null;

  if (data.items.length === 0) {
    return (
      <p className="text-sm text-navy-100/40">
        Nenhuma proposta vinculada a este cliente.
      </p>
    );
  }

  return (
    <div>
      <div className="divide-y divide-white/5 rounded-xl border border-white/10 bg-white/5">
        {data.items.map((proposal) => (
          <Link
            key={proposal.id}
            href={`/dashboard/propostas/${proposal.id}`}
            className="flex items-center justify-between gap-4 p-4 transition-colors hover:bg-white/5"
          >
            <div className="min-w-0">
              <p className="text-sm font-medium text-white">
                {PROPOSAL_STATUS_LABELS[proposal.status]}
                {proposal.isCurrent ? " · atual do negócio" : ""}
              </p>
              {proposal.validUntil && (
                <p className="text-xs text-navy-100/50">
                  Válida até{" "}
                  {new Date(proposal.validUntil).toLocaleDateString("pt-BR")}
                </p>
              )}
            </div>
            <p className="shrink-0 text-sm font-medium text-white">
              {brl.format(proposal.total)}
            </p>
          </Link>
        ))}
      </div>
      <Pager
        page={data.page}
        pageSize={data.pageSize}
        total={data.total}
        onChange={setPage}
      />
    </div>
  );
}
