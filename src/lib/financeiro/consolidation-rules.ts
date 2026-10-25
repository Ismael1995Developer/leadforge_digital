/**
 * Consolidação de faturas emitidas e não pagas — regras PURAS.
 *
 * Uma dívida só pode estar exigível em UMA fatura. Consolidar é: criar uma
 * fatura nova com o total e, no mesmo ato, tirar das de origem a
 * exigibilidade (CANCELLED + `consolidatedIntoId`). Nada disso acontece sem
 * proposta aprovada por humano, e a aprovação só vale enquanto o estado
 * financeiro for exatamente o que foi aprovado (`fingerprint`).
 *
 * FORA desta fase (decisão pendente do Opus): fatura com recebimento parcial.
 * Mudar o valor de uma fatura parcialmente paga, ou transferir só o saldo,
 * mexe nas invariantes Invoice × Payment × InvoiceReceipt — por isso ela é
 * inelegível e aparece com o motivo `PARTIALLY_PAID`.
 */

import { createHash } from "crypto";

export type IneligibleReason =
  | "NOT_RECEIVABLE"
  | "NOT_PENDING"
  | "DELETED"
  | "ALREADY_CONSOLIDATED"
  | "PARTIALLY_PAID"
  | "HAS_PAYMENT"
  | "PAYMENT_IN_FLIGHT"
  | "RECURRING"
  | "NOT_HOURLY_BILLING"
  | "SENSITIVE"
  | "OTHER_CLIENT";

export interface ConsolidationInvoiceFacts {
  id: string;
  clientId: string | null;
  type: string;
  status: string;
  amountCents: number;
  paidAmountCents: number | null;
  paymentId: string | null;
  billingRunId: string | null;
  deletedAt: Date | null;
  consolidatedIntoId: string | null;
  recurring: boolean;
  contractId: string | null;
  proposalId: string | null;
  isInitialCharge: boolean;
  sensitive: boolean;
  dueDate: Date;
  updatedAt: Date;
  /** Fechamentos por horas ligados a esta fatura. */
  runs: Array<{
    id: string;
    status: string;
    totalAmountCents: number;
  }>;
  /** Pagamentos do gateway sem desfecho para esta fatura. */
  inFlightPayments: number;
}

export function ineligibleReason(
  inv: ConsolidationInvoiceFacts,
  clientId: string,
): IneligibleReason | null {
  if (inv.deletedAt) return "DELETED";
  if (inv.clientId !== clientId) return "OTHER_CLIENT";
  if (inv.type !== "RECEIVABLE") return "NOT_RECEIVABLE";
  if (inv.consolidatedIntoId) return "ALREADY_CONSOLIDATED";
  if (inv.status !== "PENDING") return "NOT_PENDING";
  if ((inv.paidAmountCents ?? 0) > 0) return "PARTIALLY_PAID";
  if (inv.paymentId) return "HAS_PAYMENT";
  if (inv.inFlightPayments > 0) return "PAYMENT_IN_FLIGHT";
  if (inv.recurring) return "RECURRING";
  // Só fatura nascida do fechamento por horas: contrato, proposta e cobrança
  // inicial têm efeitos em Deal, liberação de serviço e ciclo de vida.
  if (
    !inv.billingRunId ||
    inv.contractId ||
    inv.proposalId ||
    inv.isInitialCharge ||
    inv.runs.length === 0
  ) {
    return "NOT_HOURLY_BILLING";
  }
  if (inv.sensitive) return "SENSITIVE";
  return null;
}

export interface SnapshotInvoice {
  id: string;
  amountCents: number;
  dueDate: string;
  billingRunId: string | null;
  runs: Array<{ id: string; totalAmountCents: number }>;
}

export interface ConsolidationSnapshot {
  clientId: string;
  invoices: SnapshotInvoice[];
  totalCents: number;
}

export function buildSnapshot(
  clientId: string,
  invoices: ConsolidationInvoiceFacts[],
): ConsolidationSnapshot {
  const rows = [...invoices]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((i) => ({
      id: i.id,
      amountCents: i.amountCents,
      dueDate: i.dueDate.toISOString(),
      billingRunId: i.billingRunId,
      runs: [...i.runs]
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((r) => ({ id: r.id, totalAmountCents: r.totalAmountCents })),
    }));
  return {
    clientId,
    invoices: rows,
    totalCents: rows.reduce((s, r) => s + r.amountCents, 0),
  };
}

/**
 * Estado financeiro canônico das faturas de origem. Qualquer mudança de
 * valor, status, pagamento, vencimento, fechamento ou pagamento em andamento
 * altera o hash e expira a aprovação.
 */
export function fingerprintOf(invoices: ConsolidationInvoiceFacts[]): string {
  const canonical = [...invoices]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((i) => [
      i.id,
      i.status,
      i.amountCents,
      i.paidAmountCents ?? 0,
      i.paymentId ?? "",
      i.consolidatedIntoId ?? "",
      i.billingRunId ?? "",
      i.dueDate.toISOString(),
      i.updatedAt.toISOString(),
      i.inFlightPayments,
      [...i.runs]
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((r) => [r.id, r.status, r.totalAmountCents]),
    ]);
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

/** Flag de execução: só "true" (sem caixa, com trim) liga. */
export function invoiceConsolidationEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return (
    String(env.INVOICE_CONSOLIDATION_ENABLED ?? "")
      .trim()
      .toLowerCase() === "true"
  );
}

export const MIN_INVOICES = 2;
export const MAX_INVOICES = 24;
