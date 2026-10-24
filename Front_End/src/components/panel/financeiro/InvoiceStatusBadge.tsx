import {
  INVOICE_STATUS_LABELS,
  type InvoiceDTO,
} from "@backend/lib/financeiro/types";

/**
 * Selo de status do lançamento — o mesmo no Financeiro e no Planejamento.
 * Parcial não é status no banco: é PENDING com parte paga, e aparece como
 * "Pendente · Parcial" (ou "Em atraso · Parcial").
 */
export function InvoiceStatusBadge({
  invoice,
  paidLabel = "Pago",
}: {
  invoice: InvoiceDTO;
  /** "Paga" no Planejamento (conta), "Pago" no Financeiro (lançamento). */
  paidLabel?: string;
}) {
  if (invoice.status === "PAID") {
    return (
      <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] text-emerald-300">
        {paidLabel}
      </span>
    );
  }
  if (invoice.status === "CANCELLED") {
    return (
      <span
        title={invoice.cancelReason ?? undefined}
        className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] text-navy-100/50 line-through"
      >
        {INVOICE_STATUS_LABELS.CANCELLED}
      </span>
    );
  }
  if (invoice.partial) {
    return (
      <span className="rounded-full bg-amber-400/15 px-2 py-0.5 text-[11px] text-amber-200">
        {invoice.overdue ? "Em atraso" : "Pendente"} · Parcial
      </span>
    );
  }
  if (invoice.overdue) {
    return (
      <span className="rounded-full bg-red-500/15 px-2 py-0.5 text-[11px] text-red-300">
        Em atraso
      </span>
    );
  }
  return (
    <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] text-navy-100/60">
      {INVOICE_STATUS_LABELS.PENDING}
    </span>
  );
}
