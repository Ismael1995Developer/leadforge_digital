/**
 * Fatura de uma série recorrente do ciclo de vida do cliente SaaS
 * (`Invoice.recurrenceManagedBy = CUSTOMER_LIFECYCLE`, PR 4C.1) — regra PURA.
 *
 * A série é gerida só pelo ciclo de vida: a próxima fatura nasce da âncora (o
 * vencimento da 1ª fatura paga), do último valor e da cadência congelada.
 * Edição comum não pode mexer na identidade da série nem duplicar a próxima
 * ocorrência:
 *
 * - "Adiar" zera `recurringSpawned` e empurra o vencimento — a próxima fatura
 *   seria gerada de novo. Bloqueado nestas séries.
 * - `recurring` e `recurrenceCadence` são a identidade (um ligaria o motor
 *   genérico, o outro mudaria o período). Bloqueados.
 * - O vencimento da fatura PAGA é a âncora de toda a série. Bloqueado.
 *
 * Continua editável: o valor da próxima fatura PENDING (ela vira a base de
 * preço das seguintes), descrição, observações, categoria e a baixa. Fatura
 * fora da série não passa por aqui.
 */

import { BadRequestError } from "@/lib/api-errors";
import type { InvoiceUpdateInput } from "./validation";

export interface LifecycleSeriesInvoiceFacts {
  recurrenceManagedBy: string | null;
  status: string;
  dueDate: string;
  recurring: boolean;
  recurrenceCadence: string | null;
}

const SERIES_MESSAGE =
  "Esta cobrança faz parte da recorrência automática do cliente (ciclo de vida) e a identidade da série não pode ser alterada por aqui.";

export function isLifecycleSeriesInvoice(
  existing: Pick<LifecycleSeriesInvoiceFacts, "recurrenceManagedBy">,
): boolean {
  return existing.recurrenceManagedBy === "CUSTOMER_LIFECYCLE";
}

/** "Adiar" nunca vale para a série do ciclo de vida. */
export function assertLifecycleSeriesPostponable(
  existing: Pick<LifecycleSeriesInvoiceFacts, "recurrenceManagedBy">,
): void {
  if (!isLifecycleSeriesInvoice(existing)) return;
  throw new BadRequestError(
    "Esta cobrança faz parte da recorrência automática do cliente e não pode ser adiada: a próxima cobrança seria gerada duas vezes. Se precisar mudar o vencimento, edite a data desta cobrança.",
  );
}

/** Edição que mexeria na identidade da série. */
export function assertLifecycleSeriesEditable(
  existing: LifecycleSeriesInvoiceFacts,
  input: Omit<InvoiceUpdateInput, "cancelReason">,
): void {
  if (!isLifecycleSeriesInvoice(existing)) return;
  if (input.recurring !== undefined && input.recurring !== existing.recurring) {
    throw new BadRequestError(SERIES_MESSAGE);
  }
  if (
    input.recurrenceCadence !== undefined &&
    input.recurrenceCadence !== existing.recurrenceCadence
  ) {
    throw new BadRequestError(SERIES_MESSAGE);
  }
  if (
    existing.status === "PAID" &&
    input.dueDate !== undefined &&
    input.dueDate !== existing.dueDate.slice(0, 10)
  ) {
    throw new BadRequestError(
      "O vencimento de uma cobrança paga da recorrência automática é a âncora da série e não pode ser alterado.",
    );
  }
}
