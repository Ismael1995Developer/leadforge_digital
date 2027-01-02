/**
 * Fatura nascida de um fechamento por horas (`Invoice.billingRunId`) — regra
 * PURA.
 *
 * O valor dessa fatura É o total congelado do BillingRun FINALIZED. A edição
 * comum não pode fazê-los divergir em silêncio, nem desfazer a fatura por
 * fora do estorno do fechamento (`faturamento-horas/repository.ts:
 * cancelBillingRun`) — é o estorno que devolve as horas ao próximo
 * fechamento e deixa a trilha de auditoria.
 *
 * Continua editável o que não mexe em dinheiro nem em rastreabilidade:
 * descrição, vencimento, observações, categoria, tipo de linha e a baixa
 * (PENDING ↔ PAID). Fatura sem `billingRunId` não passa por aqui.
 */

import { ConflictError } from "@backend/lib/api-errors";
import type { InvoiceUpdateInput } from "./validation";

export interface BillingRunInvoiceFacts {
  billingRunId: string | null;
  amount: number;
  type: string;
  clientId: string | null;
  recurring: boolean;
  recurrenceCadence: string | null;
  status: string;
}

export type LockedField =
  | "amount"
  | "type"
  | "clientId"
  | "recurring"
  | "recurrenceCadence"
  | "recurrenceEnd"
  | "status";

const FIELD_LABEL: Record<LockedField, string> = {
  amount: "valor",
  type: "tipo",
  clientId: "cliente",
  recurring: "recorrência",
  recurrenceCadence: "recorrência",
  recurrenceEnd: "recorrência",
  status: "cancelamento",
};

const cents = (value: number) => Math.round(value * 100);

/** Campos que a edição pediria para mudar e que a fatura de fechamento trava. */
export function billingRunInvoiceViolations(
  existing: BillingRunInvoiceFacts,
  input: InvoiceUpdateInput,
): LockedField[] {
  if (!existing.billingRunId) return [];
  const locked: LockedField[] = [];
  if (
    input.amount !== undefined &&
    cents(input.amount) !== cents(existing.amount)
  )
    locked.push("amount");
  if (input.type !== undefined && input.type !== existing.type)
    locked.push("type");
  if (input.clientId !== undefined && input.clientId !== existing.clientId)
    locked.push("clientId");
  if (input.recurring !== undefined && input.recurring !== existing.recurring)
    locked.push("recurring");
  if (
    input.recurrenceCadence !== undefined &&
    input.recurrenceCadence !== existing.recurrenceCadence
  )
    locked.push("recurrenceCadence");
  // Feature-080: fatura de fechamento não é série, então não tem fim.
  if (input.recurrenceEndDate || input.recurrenceMaxOccurrences)
    locked.push("recurrenceEnd");
  // Entrar ou sair de CANCELLED: cancelar é o estorno; "descancelar" cobraria
  // de novo horas que o estorno já devolveu.
  if (
    input.status !== undefined &&
    input.status !== existing.status &&
    (input.status === "CANCELLED" || existing.status === "CANCELLED")
  )
    locked.push("status");
  return locked;
}

export function assertBillingRunInvoiceEditable(
  existing: BillingRunInvoiceFacts,
  input: InvoiceUpdateInput,
): void {
  const locked = billingRunInvoiceViolations(existing, input);
  if (!locked.length) return;
  const labels = [...new Set(locked.map((f) => FIELD_LABEL[f]))].join(", ");
  throw new ConflictError(
    `Fatura gerada por fechamento por horas: ${labels} não pode ser alterado aqui. O valor é o total congelado do fechamento — para desfazer, use "Estornar" em Financeiro › Faturamento por horas.`,
  );
}

export function assertBillingRunInvoiceRemovable(
  existing: Pick<BillingRunInvoiceFacts, "billingRunId">,
): void {
  if (!existing.billingRunId) return;
  throw new ConflictError(
    'Fatura gerada por fechamento por horas não pode ser excluída — use "Estornar" em Financeiro › Faturamento por horas.',
  );
}
