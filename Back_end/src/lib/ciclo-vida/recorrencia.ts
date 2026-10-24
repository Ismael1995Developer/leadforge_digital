/**
 * Recorrência do cliente SaaS (PR 4C.1) — regras PURAS, sem banco nem relógio.
 *
 * A série nasce da 1ª cobrança do ciclo de vida, depois de paga, e é gerida
 * exclusivamente pelo ciclo de vida (`Invoice.recurrenceManagedBy`). Aqui só
 * ficam as contas de data; quem grava é `recorrencia-repository.ts`.
 *
 * Âncora = `dueDate` da 1ª fatura paga. Todo vencimento é calculado a partir
 * dela, nunca da ocorrência anterior:
 *
 *     vencimento(k) = âncora + k períodos      (dia limitado ao fim do mês)
 *
 * Assim 31/01 → 28/02 → 31/03 → 30/04 → 31/05, sem a deriva 31 → 28 → 28.
 *
 * Datas são "dias" (meia-noite UTC, como o Financeiro grava `dueDate`); "hoje"
 * é a chave `YYYY-MM-DD` no fuso da operação, calculada por quem chama.
 */

import type { SitePackageBillingPeriod } from "@prisma/client";
import { addMonths } from "@backend/lib/shared/recurrence";
import { addDaysToDateKey } from "./status";
import { LIFECYCLE_POLICY } from "./types";

export type LifecycleRecurrenceCadence = "MONTHLY" | "YEARLY";

/**
 * Periodicidade da série a partir do plano contratado. `ONE_TIME` (e plano
 * desconhecido) = sem recorrência. É lida UMA vez, na criação da série, e fica
 * congelada em `Invoice.recurrenceCadence`: o pacote mudar depois não muda a
 * série.
 */
export function cadenceForPricePeriod(
  period: SitePackageBillingPeriod | null | undefined,
): LifecycleRecurrenceCadence | null {
  if (period === "MONTHLY") return "MONTHLY";
  if (period === "YEARLY") return "YEARLY";
  return null;
}

export function monthsForLifecycleCadence(
  cadence: LifecycleRecurrenceCadence,
): number {
  return cadence === "YEARLY" ? 12 : 1;
}

/** `YYYY-MM-DD` de um `dueDate` do Financeiro. */
export function dueKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function dateFromKey(key: string): Date {
  return new Date(`${key}T00:00:00.000Z`);
}

/** Vencimento "de calendário" do período `k` (k = 0 é a própria âncora). */
export function nominalDueDate(
  anchor: Date,
  cadence: LifecycleRecurrenceCadence,
  k: number,
): Date {
  return addMonths(anchor, monthsForLifecycleCadence(cadence) * k);
}

/**
 * Maior `k` cujo vencimento de calendário não passa de `due`. Um vencimento
 * deslocado pelo mínimo de dias (`shifted`) fica entre o período dele e o
 * seguinte, então devolve o período certo. Antes da âncora: 0.
 */
export function periodIndexOf(
  anchor: Date,
  cadence: LifecycleRecurrenceCadence,
  due: Date,
): number {
  const dueMs = due.getTime();
  let k = 0;
  // Teto defensivo (100 anos mensais): a conta nunca deve chegar nele.
  while (
    k < 1200 &&
    nominalDueDate(anchor, cadence, k + 1).getTime() <= dueMs
  ) {
    k += 1;
  }
  return k;
}

export interface NextOccurrencePlan {
  /** Período (a partir da âncora) que esta fatura cobre. */
  index: number;
  /** Vencimento de calendário, pela âncora. */
  nominalDueDate: Date;
  /** Vencimento efetivo: o de calendário, ou hoje + mínimo se já está colado. */
  dueDate: Date;
  /** `true` quando o mínimo de dias deslocou SÓ esta fatura. */
  shifted: boolean;
  /** Primeiro dia em que a fatura pode ser gerada (vencimento − janela). */
  opensOn: string;
}

/**
 * Próxima ocorrência da série, dado o vencimento da mais recente.
 *
 * - Parte do período seguinte ao último gerado.
 * - Períodos que já ficaram para trás (cliente suspenso, pago em atraso) são
 *   PULADOS, nunca cobrados retroativamente: vale o primeiro aniversário da
 *   âncora que não é anterior a hoje.
 * - Se esse vencimento está a menos de `minDaysToDue` dias, só esta fatura
 *   vence em hoje + mínimo; a âncora e as faturas seguintes não mudam.
 */
export function planNextOccurrence(input: {
  anchor: Date;
  cadence: LifecycleRecurrenceCadence;
  /** Maior vencimento já existente na série (qualquer status, sem excluídas). */
  latestDueDate: Date;
  /** Hoje, `YYYY-MM-DD`, no fuso da operação. */
  todayKey: string;
}): NextOccurrencePlan {
  const { anchor, cadence, latestDueDate, todayKey } = input;
  const policy = LIFECYCLE_POLICY.recurrence;

  let index = periodIndexOf(anchor, cadence, latestDueDate) + 1;
  let nominal = nominalDueDate(anchor, cadence, index);
  while (index < 1200 && dueKey(nominal) < todayKey) {
    index += 1;
    nominal = nominalDueDate(anchor, cadence, index);
  }

  const nominalKey = dueKey(nominal);
  const minimumKey = addDaysToDateKey(todayKey, policy.minDaysToDue);
  const effectiveKey = nominalKey >= minimumKey ? nominalKey : minimumKey;
  return {
    index,
    nominalDueDate: nominal,
    dueDate: dateFromKey(effectiveKey),
    shifted: effectiveKey !== nominalKey,
    opensOn: addDaysToDateKey(nominalKey, -policy.generationLeadDays),
  };
}

/** A fatura já pode ser gerada hoje? (janela de `generationLeadDays` dias) */
export function isInGenerationWindow(
  plan: Pick<NextOccurrencePlan, "opensOn">,
  todayKey: string,
): boolean {
  return todayKey >= plan.opensOn;
}

const AUTO_SUFFIX =
  /\s+—\s+(?:1ª mensalidade|mensalidade \d{2}\/\d{4}|anuidade \d{4})\s*$/;

/** Descrição da fatura da série: produto + competência. */
export function recurringInvoiceDescription(
  seedDescription: string,
  cadence: LifecycleRecurrenceCadence,
  dueDate: Date,
): string {
  const base = seedDescription.replace(AUTO_SUFFIX, "").trim();
  const [year, month] = dueKey(dueDate).split("-");
  const label =
    cadence === "YEARLY" ? `anuidade ${year}` : `mensalidade ${month}/${year}`;
  return `${base} — ${label}`.slice(0, 200);
}
