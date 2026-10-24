"use client";

import { useState } from "react";
import Link from "next/link";
import type {
  ClientContractSummaryDTO,
  PaginatedResult,
} from "@backend/lib/clientes/comercial.types";
import { CONTRACT_STATUS_LABELS } from "@backend/lib/contratos/types";
import { RECURRENCE_LABELS } from "@backend/lib/comercial/types";
import { brl } from "@backend/lib/financeiro/format";
import { useComercialSection } from "./useComercialSection";
import { Pager } from "./Pager";

export function ClientContratosSection({ clientId }: { clientId: string }) {
  const [page, setPage] = useState(1);
  const { data, loading, error } = useComercialSection<
    PaginatedResult<ClientContractSummaryDTO>
  >(clientId, "contracts", page);

  if (loading && !data) {
    return <p className="text-sm text-navy-100/40">Carregando contratos...</p>;
  }
  if (error) return <p className="text-sm text-red-400">{error}</p>;
  if (!data) return null;

  if (data.items.length === 0) {
    return (
      <p className="text-sm text-navy-100/40">
        Nenhum contrato vinculado a este cliente.
      </p>
    );
  }

  return (
    <div>
      <div className="divide-y divide-white/5 rounded-xl border border-white/10 bg-white/5">
        {data.items.map((contract) => (
          <Link
            key={contract.id}
            href={`/dashboard/contratos/${contract.id}`}
            className="flex items-center justify-between gap-4 p-4 transition-colors hover:bg-white/5"
          >
            <div className="min-w-0">
              <p className="text-sm font-medium text-white">
                {CONTRACT_STATUS_LABELS[contract.status]}
              </p>
              <p className="text-xs text-navy-100/50">
                {RECURRENCE_LABELS[contract.duration]}
                {contract.signedAt
                  ? ` · assinado em ${new Date(contract.signedAt).toLocaleDateString("pt-BR")}`
                  : ` · criado em ${new Date(contract.createdAt).toLocaleDateString("pt-BR")}`}
              </p>
            </div>
            <p className="shrink-0 text-sm font-medium text-white">
              {brl.format(contract.totalValue)}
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
