/**
 * Dados de contato da empresa (telefone, e-mail, cidade) exibidos na
 * proposta comercial. Uma única linha por tenant.
 */

export interface CompanyInfoDTO {
  phone: string;
  email: string;
  location: string;
  /** Razão social ou nome completo do responsável legal — usado como
   *  CONTRATADA no Gerador de Contrato. */
  legalName: string;
  cpfCnpj: string;
  fullAddress: string;
}

/**
 * Horário de funcionamento da EMPRESA (Tickets 2C, correção arquitetural de
 * 2026-09-21) — referência única do SLA da fila. Mesmo formato de
 * `BusinessWindow` (`Back_end/src/lib/tickets/business-calendar.ts`), sem
 * `countBusinessHoursOnly`: a meta da fila é sempre em dias úteis (D1).
 *
 * NUNCA a janela do aprovador por Space (`TicketApproverConfig`, 2B) nem a
 * jornada por colaborador (`WorkSchedule`) — os dois continuam à parte, de
 * propósito (ver B9 em `docs/tickets-2c-fila-sla.md`).
 */
export interface BusinessHoursDTO {
  /** 0=domingo … 6=sábado. */
  businessDays: number[];
  /** "HH:MM" no fuso abaixo. */
  businessStart: string;
  businessEnd: string;
  /** IANA, ex.: "America/Sao_Paulo". */
  timezone: string;
}

export type CalendarExceptionKind = "CLOSED" | "OPEN";

/** Exceção autorizada do calendário da empresa (D7) — recesso, feriado
 *  local ou plantão. */
export interface CalendarExceptionDTO {
  id: string;
  /** "AAAA-MM-DD", data local no fuso de `BusinessHoursDTO.timezone`. */
  date: string;
  kind: CalendarExceptionKind;
  /** Só preenchido quando `kind === "OPEN"`. */
  start: string | null;
  end: string | null;
  reason: string;
  createdById: string;
  createdAt: string;
}
