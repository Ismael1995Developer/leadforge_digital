"use client";

import { useState } from "react";
import Link from "next/link";
import type {
  ClientDealSummaryDTO,
  PaginatedResult,
} from "@backend/lib/clientes/comercial.types";
import { DEAL_STAGE_LABELS } from "@backend/lib/crm/types";
import { brl } from "@backend/lib/financeiro/format";
import { useComercialSection } from "./useComercialSection";
import { Pager } from "./Pager";

export function ClientNegociosSection({ clientId }: { clientId: string }) {
  const [page, setPage] = useState(1);
  const { data, loading, error } = useComercialSection<
    PaginatedResult<ClientDealSummaryDTO>
  >(clientId, "deals", page);

  if (loading && !data) {
    return <p className="text-sm text-navy-100/40">Carregando negócios...</p>;
  }
  if (error) return <p className="text-sm text-red-400">{error}</p>;
  if (!data) return null;

  if (data.items.length === 0) {
    return (
      <p className="text-sm text-navy-100/40">
        Nenhum negócio vinculado a este cliente.
      </p>
    );
  }

  return (
    <div>
      <div className="divide-y divide-white/5 rounded-xl border border-white/10 bg-white/5">
        {data.items.map((deal) => (
          <div
            key={deal.id}
            className="flex items-center justify-between gap-4 p-4"
          >
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-white">
                {deal.title}
              </p>
              <p className="text-xs text-navy-100/50">
                {deal.stageName ?? DEAL_STAGE_LABELS[deal.stage]}
                {deal.pipelineName ? ` · ${deal.pipelineName}` : ""}
                {deal.assigneeName ? ` · ${deal.assigneeName}` : ""}
              </p>
            </div>
            <div className="shrink-0 text-right text-sm">
              {deal.commercialValue !== null ? (
                <p className="font-medium text-white">
                  {brl.format(deal.commercialValue)}
                </p>
              ) : deal.estimatedValue !== null ? (
                <p className="text-navy-100/50">
                  Est. {brl.format(deal.estimatedValue)}
                </p>
              ) : null}
            </div>
          </div>
        ))}
      </div>
      <Pager
        page={data.page}
        pageSize={data.pageSize}
        total={data.total}
        onChange={setPage}
      />
      <Link
        href="/dashboard/crm"
        className="mt-3 inline-block text-xs text-navy-100/40 hover:text-white hover:underline"
      >
        Abrir no CRM →
      </Link>
    </div>
  );
}
