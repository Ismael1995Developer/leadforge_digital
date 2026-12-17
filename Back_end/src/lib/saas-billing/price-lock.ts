/**
 * Preço travado por 1 ano depois de uma mudança de preço (Feature-075).
 *
 * Função PURA: recebe o estado já lido e devolve o que o job deve fazer. Não
 * lê banco, não escreve e não consulta relógio (o tempo vem por parâmetro).
 *
 * Regras do dono (2026-12-16):
 * - Quem assina numa versão anterior à liberada fica 12 meses no preço que
 *   contratou, contados da liberação da versão nova (`startedAt`).
 * - 30 dias antes do fim do ano travado sai um aviso automático.
 * - Da renovação que cai no fim do ano travado em diante, a troca de versão é
 *   proposta ao titular. Preço maior só vale com o aceite dele (D29); preço
 *   igual ou menor entra direto na renovação.
 * - Mensal sem aceite: até 3 meses no preço antigo, com uma proposta nova (o
 *   aviso do mês) a cada período. Na renovação depois dos 3 meses, a assinatura
 *   termina: não renova, a cobrança em aberto é anulada e o acesso fecha.
 * - Anual sem aceite: termina no fim do ano pago (não renova um ano inteiro no
 *   preço antigo). Se esse fim cair antes do fim dos 3 meses, o cliente usa o
 *   restante sem nova cobrança (`remainderUntil`).
 */

import type { SaasBillingCycle } from "../saas-catalog/types";
import {
  addCivilDays,
  addCivilMonths,
  commercialDate,
  commercialMidnight,
} from "./calendar";

export const PRICE_LOCK_MONTHS = 12;
export const PRICE_LOCK_NOTICE_DAYS = 30;
export const PRICE_LOCK_GRACE_MONTHS = 3;

export interface PriceLockWindow {
  /** Liberação da versão nova: começo do ano travado. */
  startedAt: Date;
  /** Meia-noite comercial do fim do ano travado. */
  lockedUntil: Date;
  /** Primeiro aviso: 30 dias antes de `lockedUntil`. */
  noticeFrom: Date;
  /** Fim dos 3 meses sem aceite. */
  graceEndsAt: Date;
}

export function priceLockWindow(startedAt: Date): PriceLockWindow {
  const startDay = commercialDate(startedAt);
  const endDay = addCivilMonths(startDay, PRICE_LOCK_MONTHS);
  return {
    startedAt,
    lockedUntil: commercialMidnight(endDay),
    noticeFrom: commercialMidnight(
      addCivilDays(endDay, -PRICE_LOCK_NOTICE_DAYS),
    ),
    graceEndsAt: commercialMidnight(
      addCivilMonths(endDay, PRICE_LOCK_GRACE_MONTHS),
    ),
  };
}

export interface PriceLockSubscription {
  status: string;
  billingCycle: SaasBillingCycle;
  /** Fim do período pago = início da próxima renovação. */
  currentPeriodEnd: Date | null;
  offerVersionId: string;
}

export interface PriceLockTransition {
  status: "proposed" | "scheduled";
  toVersionId: string;
}

export type PriceLockAction =
  | { kind: "notice" }
  | {
      kind: "propose";
      /** Já passou do fim do ano travado (é o aviso de um mês de carência). */
      grace: boolean;
      /** Renovações no preço antigo que ainda cabem antes do corte. */
      renewalsLeft: number;
    }
  | {
      kind: "cut";
      /** Anual: uso sem cobrança até aqui depois do fim do período pago. */
      remainderUntil: Date | null;
    };

export interface PriceLockInput {
  now: Date;
  window: PriceLockWindow;
  targetVersionId: string;
  subscription: PriceLockSubscription;
  /** Transição viva da organização para este produto, se houver. */
  liveTransition: PriceLockTransition | null;
  /** O aviso de 30 dias já saiu para esta assinatura e esta versão. */
  noticeSent: boolean;
  /** A cobrança da próxima renovação já deveria ser emitida agora. */
  renewalDue: boolean;
}

/** Quantas renovações mensais ainda saem no preço antigo antes do corte. */
function monthlyRenewalsLeft(periodEnd: Date, graceEndsAt: Date): number {
  let left = 0;
  let cursor = commercialDate(periodEnd);
  while (commercialMidnight(cursor).getTime() < graceEndsAt.getTime()) {
    left += 1;
    cursor = addCivilMonths(cursor, 1);
    if (left > PRICE_LOCK_GRACE_MONTHS + 1) break;
  }
  return left;
}

export function decidePriceLock(input: PriceLockInput): PriceLockAction[] {
  const { now, window, subscription: sub } = input;
  if (sub.offerVersionId === input.targetVersionId) return [];
  // Atraso, leitura, suspensão e cancelamento seguem a régua de sempre.
  if (sub.status !== "active" || !sub.currentPeriodEnd) return [];
  const live = input.liveTransition;
  // Aceitou (ou o preço não sobe): a renovação já sai na versão nova.
  if (
    live?.status === "scheduled" &&
    live.toVersionId === input.targetVersionId
  )
    return [];

  const actions: PriceLockAction[] = [];
  if (!input.noticeSent && now.getTime() >= window.noticeFrom.getTime()) {
    actions.push({ kind: "notice" });
  }

  const renewalAt = sub.currentPeriodEnd.getTime();
  // A próxima renovação ainda está dentro do ano travado: nada a propor.
  if (renewalAt < window.lockedUntil.getTime()) return actions;

  const yearly = sub.billingCycle === "yearly";
  const cutDue = yearly || renewalAt >= window.graceEndsAt.getTime();
  if (cutDue && input.renewalDue) {
    actions.push({
      kind: "cut",
      remainderUntil:
        yearly && renewalAt < window.graceEndsAt.getTime()
          ? window.graceEndsAt
          : null,
    });
    return actions;
  }

  // Outra transição viva (versão anterior, ou pedido manual) não é atropelada.
  if (live) return actions;
  actions.push({
    kind: "propose",
    grace: now.getTime() >= window.lockedUntil.getTime(),
    renewalsLeft: yearly
      ? 0
      : monthlyRenewalsLeft(sub.currentPeriodEnd, window.graceEndsAt),
  });
  return actions;
}
