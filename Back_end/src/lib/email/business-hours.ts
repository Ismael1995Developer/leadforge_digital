/**
 * Gate de horário comercial da empresa — Central de E-mails.
 *
 * Reusa o motor puro de `tickets/business-calendar` e a janela de
 * `empresa` via `getTicketCalendar` (CompanyInfo + feriados + exceções).
 * NÃO lê WorkSchedule (jornada do colaborador) nem timezone do servidor.
 */

import {
  isBusinessMoment,
  nextBusinessInstant,
  type BusinessWindow,
  type CalendarException,
} from "@backend/lib/tickets/business-calendar";
import { getTicketCalendar } from "@backend/lib/tickets/calendar-repository";

export type CompanyBusinessCalendar = {
  window: BusinessWindow;
  exceptions: CalendarException[];
};

export async function loadCompanyBusinessCalendar(): Promise<CompanyBusinessCalendar> {
  return getTicketCalendar();
}

export function isWithinBusinessHours(
  at: Date,
  calendar: CompanyBusinessCalendar,
): boolean {
  return isBusinessMoment(at, calendar.window, calendar.exceptions);
}

/** Próxima abertura comercial (ou `at` se já estiver dentro). */
export function nextBusinessOpening(
  at: Date,
  calendar: CompanyBusinessCalendar,
): Date {
  return nextBusinessInstant(at, calendar.window, calendar.exceptions);
}

export async function evaluateBusinessHours(now: Date = new Date()): Promise<{
  open: boolean;
  nextOpening: Date;
  timezone: string;
}> {
  const calendar = await loadCompanyBusinessCalendar();
  const open = isWithinBusinessHours(now, calendar);
  return {
    open,
    nextOpening: open ? now : nextBusinessOpening(now, calendar),
    timezone: calendar.window.timezone,
  };
}
