/**
 * Formatação compartilhada do módulo Financeiro.
 */

export const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

/**
 * `iso` é sempre meia-noite UTC de uma data-only (ver `toPrismaData` em
 * repository.ts). Formatar em UTC evita exibir o dia anterior em fusos
 * atrás de UTC (ex.: Brasil).
 */
export function fmtDate(iso: string): string {
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    timeZone: "UTC",
  }).format(new Date(iso));
}
