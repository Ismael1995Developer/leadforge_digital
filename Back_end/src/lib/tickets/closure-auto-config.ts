/**
 * Configuração POR SPACE do encerramento automático de chamados que aguardam
 * a confirmação do cliente (2D).
 *
 * O mecanismo já existia com prazo fixo (2 dias úteis). Aqui só se torna
 * configurável, preservando o comportamento anterior como padrão — ligado,
 * 48h úteis, sem lembrete — e valendo para o espaço sem linha configurada.
 *
 * Regras que NÃO mudam com a configuração:
 * - o silêncio nunca vira "confirmação": o motivo continua sendo
 *   `NO_REQUESTER_RESPONSE`, distinto de `REQUESTER_ACCEPTED`;
 * - só encerra pedido ENTREGUE, sem contestação, com o chamado RESOLVED e
 *   todas as tarefas concluídas (reaberto/contestado/superado nunca fecha);
 * - o prazo conta da ENTREGA do e-mail, nunca antes.
 *
 * Escrita: dono da conta (a rota usa `requireTicketsOwner`); este módulo
 * não decide permissão.
 */

import { prisma } from "@backend/lib/prisma";
import { BadRequestError } from "@backend/lib/api";
import { businessDeadline, type TicketCalendar } from "./closure";

export const CLOSURE_WINDOW_HOURS_MIN = 24;
export const CLOSURE_WINDOW_HOURS_MAX = 168;
export const CLOSURE_WINDOW_HOURS_DEFAULT = 48;

export interface ClosureAutoConfig {
  enabled: boolean;
  windowHours: number;
  businessHoursOnly: boolean;
  reminderEnabled: boolean;
}

/** Comportamento anterior à configuração existir. */
export const CLOSURE_AUTO_DEFAULTS: ClosureAutoConfig = {
  enabled: true,
  windowHours: CLOSURE_WINDOW_HOURS_DEFAULT,
  businessHoursOnly: true,
  reminderEnabled: false,
};

/** Prazo: inteiro, múltiplo de 24, entre 24 e 168 horas. */
export function validateClosureWindowHours(raw: unknown): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (
    !Number.isInteger(n) ||
    n < CLOSURE_WINDOW_HOURS_MIN ||
    n > CLOSURE_WINDOW_HOURS_MAX ||
    n % 24 !== 0
  ) {
    throw new BadRequestError(
      `O prazo deve ser múltiplo de 24 horas, entre ${CLOSURE_WINDOW_HOURS_MIN} e ${CLOSURE_WINDOW_HOURS_MAX}.`,
    );
  }
  return n;
}

/**
 * Fim do prazo contado a partir de `from`.
 * - horas úteis: N = horas/24 DIAS ÚTEIS pelo calendário da empresa (mesma
 *   leitura da fila — feriados, exceções e fuso); `null` se o calendário não
 *   tem dia útil alcançável (nunca inventa prazo);
 * - horas corridas: `from` + horas, direto.
 */
export function computeClosureDeadline(
  from: Date,
  config: Pick<ClosureAutoConfig, "windowHours" | "businessHoursOnly">,
  calendar: TicketCalendar,
): Date | null {
  if (!config.businessHoursOnly) {
    return new Date(from.getTime() + config.windowHours * 3_600_000);
  }
  return businessDeadline(from, config.windowHours / 24, calendar);
}

/**
 * Quanto antes do fim do prazo o lembrete sai: 24h, mas nunca mais de metade
 * da janela (numa janela de 24h, 12h antes).
 */
export function reminderLeadMs(windowHours: number): number {
  return Math.min(24, windowHours / 2) * 3_600_000;
}

type Row = {
  closureAutoEnabled: boolean;
  closureWindowHours: number;
  closureCountBusinessHoursOnly: boolean;
  closureReminderEnabled: boolean;
} | null;

function fromRow(row: Row): ClosureAutoConfig {
  if (!row) return CLOSURE_AUTO_DEFAULTS;
  return {
    enabled: row.closureAutoEnabled,
    windowHours: row.closureWindowHours,
    businessHoursOnly: row.closureCountBusinessHoursOnly,
    reminderEnabled: row.closureReminderEnabled,
  };
}

type Db = Pick<typeof prisma, "ticketNotificationConfig">;

export async function getClosureAutoConfig(
  tenantId: string,
  space: string,
  db: Db = prisma,
): Promise<ClosureAutoConfig> {
  const row = await db.ticketNotificationConfig.findUnique({
    where: { tenantId_space: { tenantId, space } },
    select: {
      closureAutoEnabled: true,
      closureWindowHours: true,
      closureCountBusinessHoursOnly: true,
      closureReminderEnabled: true,
    },
  });
  return fromRow(row);
}

/** Espaços (do tenant) em que o encerramento automático está DESLIGADO. */
export async function listClosureAutoDisabledSpaces(
  tenantId: string,
  db: Db = prisma,
): Promise<string[]> {
  const rows = await db.ticketNotificationConfig.findMany({
    where: { tenantId, closureAutoEnabled: false },
    select: { space: true },
  });
  return rows.map((r) => r.space);
}

export async function saveClosureAutoConfig(
  tenantId: string,
  space: string,
  input: Partial<ClosureAutoConfig>,
  updatedById?: string,
): Promise<ClosureAutoConfig> {
  const current = await getClosureAutoConfig(tenantId, space);
  const next: ClosureAutoConfig = {
    enabled: input.enabled ?? current.enabled,
    windowHours:
      input.windowHours === undefined
        ? current.windowHours
        : validateClosureWindowHours(input.windowHours),
    businessHoursOnly: input.businessHoursOnly ?? current.businessHoursOnly,
    reminderEnabled: input.reminderEnabled ?? current.reminderEnabled,
  };
  // Só as colunas do encerramento: o e-mail de novos chamados (mesma linha)
  // nunca é tocado aqui.
  const data = {
    closureAutoEnabled: next.enabled,
    closureWindowHours: next.windowHours,
    closureCountBusinessHoursOnly: next.businessHoursOnly,
    closureReminderEnabled: next.reminderEnabled,
    updatedById: updatedById ?? null,
  };
  await prisma.ticketNotificationConfig.upsert({
    where: { tenantId_space: { tenantId, space } },
    create: { tenantId, space, ...data },
    update: data,
  });
  return next;
}
