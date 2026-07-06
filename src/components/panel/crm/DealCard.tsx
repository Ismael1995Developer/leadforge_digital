"use client";

import { Building2, CircleDollarSign } from "lucide-react";
import type { DealDTO } from "@/lib/crm/types";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  maximumFractionDigits: 0,
});

/** `iso` é sempre meia-noite UTC de uma data-only; formatar em UTC evita exibir o dia anterior em fusos atrás de UTC. */
function fmt(iso: string | null): string | null {
  if (!iso) return null;
  return new Date(iso).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    timeZone: "UTC",
  });
}

export function DealCard({
  deal,
  onClick,
}: {
  deal: DealDTO;
  onClick?: () => void;
}) {
  const next = fmt(deal.nextActionAt);
  return (
    <div
      onClick={onClick}
      className="cursor-pointer rounded-lg border border-white/10 bg-navy-900 p-3 shadow-sm transition-colors hover:border-orange-400/40"
    >
      <p className="mb-1 text-sm font-medium text-white">{deal.title}</p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-navy-100/50">
        {deal.clientName && (
          <span className="inline-flex items-center gap-1">
            <Building2 className="h-3 w-3" />
            {deal.clientName}
          </span>
        )}
        {deal.estimatedValue != null && (
          <span className="inline-flex items-center gap-1 text-emerald-300/80">
            <CircleDollarSign className="h-3 w-3" />
            {brl.format(deal.estimatedValue)}
          </span>
        )}
        {deal.source && <span>{deal.source}</span>}
      </div>
      {(deal.nextAction || next) && (
        <p className="mt-1.5 truncate text-[11px] text-orange-300/80">
          {deal.nextAction}
          {next ? ` · ${next}` : ""}
        </p>
      )}
    </div>
  );
}
