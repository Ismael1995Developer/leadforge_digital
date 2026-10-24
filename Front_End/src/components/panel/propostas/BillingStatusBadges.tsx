import {
  INITIAL_CHARGE_LABELS,
  type InitialChargeState,
  type ProposalBillingStatus,
} from "@backend/lib/propostas/billing-status";

const CHARGE_CLS: Record<InitialChargeState, string> = {
  NOT_APPLICABLE: "bg-white/5 text-navy-100/50",
  PENDING: "bg-amber-500/15 text-amber-300",
  OVERDUE: "bg-red-500/15 text-red-300",
  PAID: "bg-emerald-500/15 text-emerald-300",
  ERROR: "bg-red-500/15 text-red-300",
  CANCELLED: "bg-white/5 text-navy-100/50",
};

const CONTRACT_LABELS = {
  DRAFT: "Contrato: rascunho",
  SENT: "Contrato: aguardando assinatura",
  SIGNED: "Contrato: assinado",
  CANCELLED: "Contrato: cancelado",
} as const;

/**
 * "Proposta aceita · Cobrança inicial: Pendente" — o estado vem da Invoice
 * existente; a assinatura do contrato aparece separada.
 */
export function BillingStatusBadges({
  billingStatus,
}: {
  billingStatus?: ProposalBillingStatus;
}) {
  if (!billingStatus) return null;
  const { initialCharge, contractStatus } = billingStatus;
  return (
    <span className="mt-1 flex flex-wrap items-center gap-1.5">
      <span
        data-testid="initial-charge-state"
        className={`rounded-full px-2 py-0.5 text-[11px] ${CHARGE_CLS[initialCharge.state]}`}
      >
        Cobrança inicial: {INITIAL_CHARGE_LABELS[initialCharge.state]}
      </span>
      {contractStatus && (
        <span className="rounded-full bg-white/5 px-2 py-0.5 text-[11px] text-navy-100/60">
          {CONTRACT_LABELS[contractStatus]}
        </span>
      )}
    </span>
  );
}
