/**
 * Pagamento de um lançamento — regras PURAS (sem Prisma, sem sessão).
 *
 * `Invoice.paidAmount` é o valor efetivamente pago, ACUMULADO. Não existe
 * status "parcial": PENDING/PAID é lido por cobrança, CRM, fechamento por
 * horas e bloqueio de inadimplente, e um terceiro valor exigiria revisar cada
 * um deles. O parcial é derivado — PENDING com `paidAmount` > 0 — e aparece
 * na tela como "Pendente · Parcial", com o saldo em aberto.
 *
 * Três leituras do mesmo lançamento, usadas nos dois lados (DTO e totais),
 * para a lista e os cards nunca discordarem:
 * - pago de fato: PAID vale `paidAmount ?? amount` (o histórico anterior à
 *   coluna é pago integral); PENDING vale o que já entrou; CANCELLED, nada —
 *   o cancelamento preserva os valores, mas eles deixam de contar;
 * - saldo em aberto: só PENDING, `amount − paidAmount`;
 * - parcial: PENDING com algo pago.
 */

import { addDays, toDateInputValue } from "@backend/lib/shared/dates";
import type { InvoiceStatus, InvoiceType } from "./types";

/** Abaixo de meio centavo a diferença é arredondamento, não saldo. */
export const HALF_CENT = 0.005;

export function roundCents(value: number): number {
  return Math.round(value * 100) / 100;
}

export interface PaymentFacts {
  status: InvoiceStatus;
  amount: number;
  paidAmount: number | null;
}

/** Quanto já foi pago de fato deste lançamento. */
export function paidValueOf(i: PaymentFacts): number {
  if (i.status === "PAID") return i.paidAmount ?? i.amount;
  if (i.status === "PENDING") return i.paidAmount ?? 0;
  return 0;
}

/** Quanto falta pagar (0 para pago ou cancelado). */
export function remainingOf(i: PaymentFacts): number {
  if (i.status !== "PENDING") return 0;
  return Math.max(0, roundCents(i.amount - (i.paidAmount ?? 0)));
}

/** "Pendente · Parcial": pendente com parte já paga. */
export function isPartial(i: PaymentFacts): boolean {
  return i.status === "PENDING" && (i.paidAmount ?? 0) > 0;
}

/**
 * Data de pagamento no futuro — recusada, como no painel da Karine.
 *
 * "Futuro" é depois de AMANHÃ no relógio do servidor: a folga de um dia cobre
 * o fuso (servidor em UTC, empresa em Brasília), para que o "hoje" de quem
 * está no Brasil nunca seja recusado à noite.
 */
export function isFuturePaymentDate(
  dateStr: string,
  now: Date = new Date(),
): boolean {
  return dateStr > toDateInputValue(addDays(now, 1));
}

/**
 * Coerência entre status, valor e valor pago depois de uma edição. Devolve a
 * mensagem do erro, ou `null` quando está tudo certo.
 *
 * Pago acima do total é aceito (juros, multa de atraso): o valor pago é o que
 * saiu do banco, e é ele que a conciliação precisa.
 */
export function paymentFieldsError(input: PaymentFacts): string | null {
  if (input.paidAmount === null || input.status === "CANCELLED") return null;
  if (input.status === "PAID" && input.paidAmount < input.amount - HALF_CENT) {
    return 'Valor pago menor que o total: deixe o lançamento pendente — ele fica "Parcial", com o saldo em aberto.';
  }
  if (
    input.status === "PENDING" &&
    input.paidAmount >= input.amount - HALF_CENT
  ) {
    return "O valor pago cobre o total: marque o lançamento como pago.";
  }
  return null;
}

export type PaymentStep =
  | { ok: true; paidAmount: number; settles: boolean }
  | { ok: false; error: string };

/**
 * Próximo estado de um lançamento PENDING ao registrar UM pagamento pelo
 * diálogo "Pago". `payment` ausente = paga o saldo inteiro (o clique antigo,
 * sem diálogo, continua quitando).
 */
export function applyPayment(
  current: { amount: number; paidAmount: number | null },
  payment?: number,
): PaymentStep {
  const already = current.paidAmount ?? 0;
  const remaining = roundCents(current.amount - already);
  const value = payment ?? remaining;
  if (!(value > 0)) {
    return { ok: false, error: "Informe um valor pago maior que zero." };
  }
  const total = roundCents(already + value);
  return {
    ok: true,
    paidAmount: total,
    settles: total >= current.amount - HALF_CENT,
  };
}

/** Uma linha de `groupBy([type, status])` com as somas do grupo. */
export interface PaymentGroupRow {
  type: InvoiceType;
  status: InvoiceStatus;
  /** Σ amount de todas as linhas do grupo. */
  amount: number;
  /** Σ paidAmount (nulos não somam). */
  paidAmount: number;
}

/** Σ amount só das linhas do grupo que TÊM `paidAmount`. */
export interface PaymentGroupWithPaidRow {
  type: InvoiceType;
  status: InvoiceStatus;
  amount: number;
}

export interface PaymentTotals {
  /** Saldo em aberto (PENDING − parte paga). */
  open: number;
  /** Pago de fato (PAID integral ou pelo valor pago + parte paga de PENDING). */
  paid: number;
}

/**
 * Totais por tipo a partir de dois agrupamentos do banco. Um `aggregate` só
 * não basta: o pago de um PAID é `COALESCE(paidAmount, amount)` linha a linha,
 * e o Prisma não soma expressão — então soma-se o grupo inteiro e desconta-se
 * o `amount` das linhas que trazem valor pago próprio.
 */
export function combinePaymentTotals(
  groups: PaymentGroupRow[],
  withPaid: PaymentGroupWithPaidRow[],
): Record<InvoiceType, PaymentTotals> {
  const totals: Record<InvoiceType, PaymentTotals> = {
    RECEIVABLE: { open: 0, paid: 0 },
    PAYABLE: { open: 0, paid: 0 },
  };
  for (const g of groups) {
    const t = totals[g.type];
    if (g.status === "PAID") {
      const amountWithPaid = withPaid
        .filter((w) => w.type === g.type && w.status === "PAID")
        .reduce((acc, w) => acc + w.amount, 0);
      t.paid += g.paidAmount + (g.amount - amountWithPaid);
    } else if (g.status === "PENDING") {
      t.open += g.amount - g.paidAmount;
      t.paid += g.paidAmount;
    }
  }
  for (const t of Object.values(totals)) {
    t.open = roundCents(t.open);
    t.paid = roundCents(t.paid);
  }
  return totals;
}

/**
 * Situação financeira DERIVADA de um lançamento a receber — sem coluna nova.
 * É a leitura única para relatórios, prévias de cobrança e consolidação:
 *
 * - `PAID` / `CANCELLED` / `CONSOLIDATED`: terminais (consolidada = dívida
 *   transferida para outra fatura, nunca mais exigível aqui);
 * - `PARTIAL`: PENDING com parte paga (`overdue` diz se também venceu);
 * - `OVERDUE`: PENDING, nada pago, vencimento anterior a hoje;
 * - `AWAITING_PAYMENT`: PENDING dentro do prazo.
 *
 * `dueDate` e `now` comparam por DIA (mesma convenção do restante do
 * financeiro): vence "ontem" ou antes; hoje ainda está no prazo.
 */
export type InvoiceFinancialState =
  | "AWAITING_PAYMENT"
  | "OVERDUE"
  | "PARTIAL"
  | "PAID"
  | "CANCELLED"
  | "CONSOLIDATED";

export interface InvoiceFinancialFacts extends PaymentFacts {
  dueDate: Date;
  /** Dívida transferida para outra fatura (consolidação aprovada). */
  consolidated?: boolean;
}

export interface InvoiceFinancialView {
  state: InvoiceFinancialState;
  /** PENDING com vencimento anterior a hoje (vale também para parcial). */
  overdue: boolean;
  paidAmount: number;
  remaining: number;
}

export function invoiceFinancialState(
  i: InvoiceFinancialFacts,
  now: Date,
): InvoiceFinancialView {
  const paidAmount = paidValueOf(i);
  const remaining = remainingOf(i);
  if (i.consolidated) {
    return { state: "CONSOLIDATED", overdue: false, paidAmount, remaining: 0 };
  }
  if (i.status === "PAID") {
    return { state: "PAID", overdue: false, paidAmount, remaining: 0 };
  }
  if (i.status === "CANCELLED") {
    return { state: "CANCELLED", overdue: false, paidAmount, remaining: 0 };
  }
  const overdue = toDateInputValue(i.dueDate) < toDateInputValue(now);
  const state: InvoiceFinancialState = isPartial(i)
    ? "PARTIAL"
    : overdue
      ? "OVERDUE"
      : "AWAITING_PAYMENT";
  return { state, overdue, paidAmount, remaining };
}
