import { z } from "zod";
import { isValidIanaTimezone } from "@backend/lib/usuarios/schedule";

export const updateCompanyInfoSchema = z.object({
  phone: z.string().trim().max(20).default(""),
  email: z.union([
    z.literal(""),
    z.string().trim().max(255).email("E-mail inválido"),
  ]),
  location: z.string().trim().max(120).default(""),
  legalName: z.string().trim().max(180).default(""),
  cpfCnpj: z.string().trim().max(20).default(""),
  fullAddress: z.string().trim().max(255).default(""),
});

export type UpdateCompanyInfoInput = z.infer<typeof updateCompanyInfoSchema>;

// ---------------------------------------------------------------------------
// Horário de funcionamento da empresa (Tickets 2C, etapa 3)
// ---------------------------------------------------------------------------

const HHMM_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/** "AAAA-MM-DD" corresponde a um dia real do calendário (rejeita "2026-02-30"). */
function isRealCalendarDate(dateStr: string): boolean {
  const [y, m, d] = dateStr.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return (
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === m - 1 &&
    date.getUTCDate() === d
  );
}

/**
 * Janela de expediente — mesmas regras de validação que
 * `TicketApproverConfig` já usa para o seu próprio horário
 * (`Back_end/src/lib/tickets/approver-config.ts`, `validateApproverConfig`), mais o
 * fuso IANA, que aquele módulo não valida. Sem mínimo de dias: um
 * `businessDays` vazio é uma configuração válida (o motor cai para dias
 * corridos — `Back_end/src/lib/tickets/business-calendar.ts`), não um erro.
 */
export const updateBusinessHoursSchema = z
  .object({
    businessDays: z
      .array(z.number().int().min(0).max(6))
      .max(7)
      .refine((days) => new Set(days).size === days.length, {
        message: "Dias da semana repetidos.",
      }),
    businessStart: z
      .string()
      .regex(HHMM_REGEX, "Horário de início inválido (use HH:MM)."),
    businessEnd: z
      .string()
      .regex(HHMM_REGEX, "Horário de término inválido (use HH:MM)."),
    timezone: z
      .string()
      .trim()
      .min(1, "Informe o fuso horário.")
      .refine(isValidIanaTimezone, "Fuso horário inválido."),
  })
  .refine((data) => data.businessStart < data.businessEnd, {
    message: "O horário de término deve ser depois do início.",
    path: ["businessEnd"],
  });

export type UpdateBusinessHoursInput = z.infer<
  typeof updateBusinessHoursSchema
>;

// ---------------------------------------------------------------------------
// Exceções do calendário da empresa (D7)
// ---------------------------------------------------------------------------

const MIN_REASON_LENGTH = 5;
const MAX_REASON_LENGTH = 500;

/**
 * `CLOSED` (recesso/feriado local/ponte) não usa `start`/`end` — dia inteiro
 * fechado. `OPEN` (plantão/expediente especial) exige os dois, com
 * `start < end`. Data repetida (mesmo `tenantId` + `date`) é responsabilidade
 * do banco (`@@unique`) — o repositório traduz a violação em `ConflictError`.
 */
export const createCalendarExceptionSchema = z
  .object({
    date: z
      .string()
      .regex(DATE_REGEX, "Data inválida (use AAAA-MM-DD).")
      .refine(isRealCalendarDate, "Data inválida."),
    kind: z.enum(["CLOSED", "OPEN"]),
    start: z
      .string()
      .regex(HHMM_REGEX, "Horário de início inválido.")
      .optional(),
    end: z
      .string()
      .regex(HHMM_REGEX, "Horário de término inválido.")
      .optional(),
    reason: z
      .string()
      .trim()
      .min(
        MIN_REASON_LENGTH,
        `O motivo precisa de pelo menos ${MIN_REASON_LENGTH} caracteres.`,
      )
      .max(MAX_REASON_LENGTH),
  })
  .refine((data) => data.kind !== "OPEN" || Boolean(data.start && data.end), {
    message: "Informe o início e o fim do expediente especial.",
    path: ["start"],
  })
  .refine((data) => !data.start || !data.end || data.start < data.end, {
    message: "O fim deve ser depois do início.",
    path: ["end"],
  });

export type CreateCalendarExceptionInput = z.infer<
  typeof createCalendarExceptionSchema
>;
