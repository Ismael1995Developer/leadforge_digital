/**
 * Agrupamento de lançamentos do Financeiro por mês de vencimento. Reutilizado
 * pelo Planejamento (só PAYABLE) e pelo Financeiro/Financeiro Pessoal (ambos
 * os tipos, com subtotal separado por tipo).
 */

import type { InvoiceDTO } from "./types";

export interface MonthGroup {
  /** Chave "AAAA-MM". */
  key: string;
  /** Rótulo formatado, ex.: "Julho de 2026". */
  label: string;
  items: InvoiceDTO[];
  totalReceivable: number;
  totalPayable: number;
}

/** Chave de agrupamento "AAAA-MM" a partir do vencimento (ISO). */
export function monthKey(iso: string): string {
  return iso.slice(0, 7);
}

export function monthLabel(key: string): string {
  const [year, month] = key.split("-").map(Number);
  const d = new Date(year!, month! - 1, 1);
  const label = d.toLocaleDateString("pt-BR", {
    month: "long",
    year: "numeric",
  });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** Agrupa lançamentos por mês de vencimento (assume `invoices` já ordenado por dueDate). */
export function groupByMonth(invoices: InvoiceDTO[]): MonthGroup[] {
  const groups: MonthGroup[] = [];
  for (const inv of invoices) {
    const key = monthKey(inv.dueDate);
    let group = groups.at(-1);
    if (!group || group.key !== key) {
      group = {
        key,
        label: monthLabel(key),
        items: [],
        totalReceivable: 0,
        totalPayable: 0,
      };
      groups.push(group);
    }
    group.items.push(inv);
    // Cancelado continua na lista (é histórico), mas não soma no mês — senão
    // cancelar, que substituiu "excluir", inflaria o subtotal.
    if (inv.status === "CANCELLED") continue;
    if (inv.type === "RECEIVABLE") group.totalReceivable += inv.amount;
    else group.totalPayable += inv.amount;
  }
  return groups;
}
