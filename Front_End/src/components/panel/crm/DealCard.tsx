"use client";

import { Building2, CircleDollarSign, UserRound, Clock } from "lucide-react";
import { FaWhatsapp } from "react-icons/fa";
import type { DealDTO } from "@backend/lib/crm/types";
import { DEAL_TEMPERATURE_LABELS } from "@backend/lib/crm/types";

const TEMPERATURE_DOT: Record<string, string> = {
  HOT: "bg-red-400",
  WARM: "bg-orange-400",
  COLD: "bg-sky-400",
};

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
  onWhatsAppClick,
}: {
  deal: DealDTO;
  onClick?: () => void;
  onWhatsAppClick?: () => void;
}) {
  const next = fmt(deal.nextActionAt);
  const overdue =
    deal.nextActionAt != null &&
    new Date(deal.nextActionAt) < new Date() &&
    deal.stage !== "WON" &&
    deal.stage !== "LOST";
  return (
    <div
      onClick={onClick}
      className="cursor-pointer rounded-lg border border-white/10 bg-navy-900 p-3 shadow-sm transition-colors hover:border-orange-400/40"
    >
      <div className="mb-1 flex items-start justify-between gap-2">
        <p className="text-sm font-medium text-white">{deal.title}</p>
        <div className="flex shrink-0 items-center gap-1.5">
          {onWhatsAppClick && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onWhatsAppClick();
              }}
              title="Enviar WhatsApp"
              className="text-navy-100/40 transition-colors hover:text-emerald-400"
            >
              <FaWhatsapp className="h-3.5 w-3.5" />
            </button>
          )}
          {deal.temperature && (
            <span
              title={DEAL_TEMPERATURE_LABELS[deal.temperature]}
              className={`h-2 w-2 rounded-full ${TEMPERATURE_DOT[deal.temperature]}`}
            />
          )}
        </div>
      </div>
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
        {deal.assigneeName && (
          <span className="inline-flex items-center gap-1">
            <UserRound className="h-3 w-3" />
            {deal.assigneeName}
          </span>
        )}
        {deal.source && <span>{deal.source}</span>}
      </div>
      {deal.tagNames.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {deal.tagNames.map((tag) => (
            <span
              key={tag}
              className="rounded-full bg-white/5 px-1.5 py-0.5 text-[10px] text-navy-100/60"
            >
              {tag}
            </span>
          ))}
        </div>
      )}
      {(deal.nextAction || next) && (
        <p
          className={`mt-1.5 flex items-center gap-1 truncate text-[11px] ${
            overdue ? "text-red-300" : "text-orange-300/80"
          }`}
        >
          {overdue && <Clock className="h-3 w-3 shrink-0" />}
          {deal.nextAction}
          {next ? ` · ${next}` : ""}
        </p>
      )}
    </div>
  );
}
