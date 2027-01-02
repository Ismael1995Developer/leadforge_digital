/**
 * Fatura de uma série recorrente do ciclo de vida do cliente SaaS
 * (`Invoice.recurrenceManagedBy = CUSTOMER_LIFECYCLE`, PR 4C.1/4C.2) — regra
 * PURA.
 *
 * A série é gerida só pelo ciclo de vida: a próxima fatura nasce da âncora (o
 * vencimento da 1ª fatura paga), do último valor e da cadência congelada.
 * Edição comum não pode mexer na identidade da série, quebrar a sequência nem
 * duplicar a próxima ocorrência:
 *
 * - "Adiar" empurra o vencimento, que decide a posição da próxima fatura —
 *   pularia ou repetiria competências. Bloqueado nestas séries.
 * - `recurring`, `recurrenceCadence` e o fim da série são a identidade (um ligaria o motor
 *   genérico, o outro mudaria o período). Bloqueados.
 * - O VENCIMENTO não se edita: o da fatura paga é a âncora de toda a série e o
 *   da PENDING decide a posição da próxima (editá-lo pularia ou repetiria
 *   competências). Não existe, hoje, "prorrogação excepcional" separada da
 *   mudança estrutural — bloqueado até existir (pendência registrada).
 * - EXCLUIR uma fatura da série (soft delete) deixaria a anterior marcada
 *   como "já gerou a próxima" sem sucessora: a série pararia em silêncio.
 *   Bloqueado — cancela-se (com motivo), nunca se exclui.
 *
 * Continua editável: o valor da próxima fatura PENDING (ela vira a base de
 * preço das seguintes), descrição, observações, categoria, a baixa e o
 * cancelamento com motivo. Fatura fora da série não passa por aqui.
 */

import { BadRequestError } from "@backend/lib/api-errors";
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
    "Esta cobrança faz parte da recorrência automática do cliente e não pode ser adiada: a sequência de vencimentos é calculada a partir da âncora da série.",
  );
}

/** Excluir (soft delete) uma fatura da série quebraria a sequência. */
export function assertLifecycleSeriesRemovable(
  existing: Pick<LifecycleSeriesInvoiceFacts, "recurrenceManagedBy">,
): void {
  if (!isLifecycleSeriesInvoice(existing)) return;
  throw new BadRequestError(
    "Esta cobrança faz parte da recorrência automática do cliente e não pode ser excluída: a série deixaria de gerar as próximas. Cancele a cobrança informando o motivo — o histórico fica preservado.",
  );
}

/** Edição que mexeria na identidade ou na sequência da série. */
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
  // Feature-080: quem encerra esta série é o ciclo de vida, não uma data.
  if (input.recurrenceEndDate || input.recurrenceMaxOccurrences) {
    throw new BadRequestError(SERIES_MESSAGE);
  }
  if (
    input.dueDate !== undefined &&
    input.dueDate !== existing.dueDate.slice(0, 10)
  ) {
    throw new BadRequestError(
      existing.status === "PAID"
        ? "O vencimento de uma cobrança paga da recorrência automática é a âncora da série e não pode ser alterado."
        : "O vencimento de uma cobrança da recorrência automática não pode ser alterado: a sequência de datas é calculada a partir da âncora da série.",
    );
  }
}
