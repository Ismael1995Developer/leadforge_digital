/**
 * Adaptador FINO do lado Tickets sobre o horário de funcionamento da
 * empresa — nunca guarda dado próprio. Só converte o que
 * `Back_end/src/lib/empresa/repository.ts` já lê (`CompanyInfo` estendido +
 * `CompanyCalendarException`) para o formato que
 * `Back_end/src/lib/tickets/business-calendar.ts` (motor puro, etapa 1) consome.
 *
 * NUNCA lê `WorkSchedule` (jornada por colaborador) nem
 * `TicketApproverConfig` (janela do aprovador, escalonamento de 48h da 2B)
 * — correção arquitetural de 2026-09-21, ver `docs/tickets-2c-fila-sla.md`,
 * seção 3.5 e B9. O dono do dado é `Back_end/src/lib/empresa/*`; este arquivo não
 * duplica nada, só empacota.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import {
  getBusinessHours,
  listCalendarExceptions,
} from "@backend/lib/empresa/repository";
import type { BusinessWindow, CalendarException } from "./business-calendar";

/** Cliente global ou o de uma transação em curso — ver `empresa/repository`. */
type PrismaOrTx = typeof prisma | Prisma.TransactionClient;

export async function getTicketBusinessWindow(
  client: PrismaOrTx = prisma,
): Promise<BusinessWindow> {
  const hours = await getBusinessHours(client);
  return {
    businessDays: hours.businessDays,
    businessStart: hours.businessStart,
    businessEnd: hours.businessEnd,
    timezone: hours.timezone,
  };
}

export async function getTicketCalendarExceptions(
  client: PrismaOrTx = prisma,
): Promise<CalendarException[]> {
  const exceptions = await listCalendarExceptions(client);
  return exceptions.map((exception) => ({
    date: exception.date,
    kind: exception.kind,
    start: exception.start ?? undefined,
    end: exception.end ?? undefined,
  }));
}

/**
 * Janela + exceções juntas — o par que toda chamada ao motor puro precisa
 * (`addBusinessDays`, `computeSlaStartDueAt`, etc.). Quem grava um prazo lê
 * os dois de uma vez, para a decisão contar a mesma história (mesmo
 * princípio da leitura do aprovador na triagem, 2B).
 *
 * As duas leituras são SEQUENCIAIS, não `Promise.all`: passando o cliente de
 * uma transação (entrada na fila, etapa 4), disparar consultas concorrentes
 * no mesmo cliente interativo do Prisma é justamente o que não se faz. São
 * duas consultas baratas numa tabela de uma linha e numa lista pequena.
 */
export async function getTicketCalendar(client: PrismaOrTx = prisma): Promise<{
  window: BusinessWindow;
  exceptions: CalendarException[];
}> {
  const window = await getTicketBusinessWindow(client);
  const exceptions = await getTicketCalendarExceptions(client);
  return { window, exceptions };
}
