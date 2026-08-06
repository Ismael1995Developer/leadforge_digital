/**
 * Recorrência de atividade (CRM Fase 4, §9) — dias/semanas, distinto do
 * motor de meses (addMonths/monthsForCadence, src/lib/shared/recurrence.ts)
 * usado por Financeiro/Contratos. Puro, sem I/O.
 */

import type { TaskRecurrence } from "@prisma/client";

const DAYS_FOR_CADENCE: Record<TaskRecurrence, number> = {
  DAILY: 1,
  WEEKLY: 7,
  BIWEEKLY: 14,
  MONTHLY: 30,
};

/** Próxima data a partir de `date`, avançando pela cadência informada. */
export function addTaskRecurrence(date: Date, cadence: TaskRecurrence): Date {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + DAYS_FOR_CADENCE[cadence]);
  return next;
}
