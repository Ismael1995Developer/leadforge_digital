/**
 * Schemas Zod do fechamento por horas. Datas são LOCAIS (YYYY-MM-DD) no fuso
 * da empresa; a conversão para instantes é de `period.ts`.
 */

import { z } from "zod";

const localDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida (use AAAA-MM-DD)");

const id = z.string().trim().min(1).max(40);

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

const optId = z.preprocess(emptyToUndef, id.optional());

export const billingRunInputSchema = z.object({
  clientId: id,
  startDate: localDate,
  endDate: localDate,
});

/** Várias competências (fechamentos FINALIZED) numa mesma fatura. */
export const invoiceBillingRunsSchema = z
  .object({
    runIds: z.array(id).min(1).max(24),
    dueDate: localDate,
  })
  .strict();

/** Acúmulo de competências pendentes: cliente e (opcional) data-limite. */
export const accumulateSchema = z
  .object({
    clientId: id,
    /** Obrigatória: o acúmulo nunca varre "desde sempre". */
    fromDate: localDate,
    beforeDate: z.preprocess(emptyToUndef, localDate.optional()),
  })
  .strict();

export const cancelBillingRunSchema = z.object({
  reason: z.preprocess(emptyToUndef, z.string().trim().max(500).optional()),
});

export const invoiceBillingRunSchema = z.object({
  dueDate: localDate,
});

/** Envio do relatório ao Client: modo e id do pedido (duplo clique). */
export const sendStatementSchema = z
  .object({
    mode: z.enum(["RESUMIDO", "DETALHADO"]),
    requestId: z.string().uuid(),
  })
  .strict();

export const billingRunListSchema = z.object({
  clientId: optId,
  status: z.preprocess(
    emptyToUndef,
    z.enum(["DRAFT", "FINALIZED", "INVOICED", "CANCELLED"]).optional(),
  ),
});

export const reportFiltersSchema = z.object({
  startDate: localDate,
  endDate: localDate,
  clientId: optId,
  projectPlanId: optId,
  ticketId: optId,
  userId: optId,
});

export const reportSectionSchema = z.enum([
  "horas",
  "projetos",
  "chamados",
  "clientes",
  "estimado",
]);

export const exportFormatSchema = z.enum(["csv", "xlsx"]).default("csv");

/** Centavos por hora; null limpa o valor (volta a "não configurado"). */
const defaultRateCents = z
  .number()
  .int("Use centavos inteiros")
  .min(0, "O valor/hora não pode ser negativo")
  .max(100_000_000, "Valor/hora acima do limite suportado")
  .nullable();

/**
 * Configuração do fechamento por horas do espaço. Campo ausente = não mexe.
 * `.strict()`: tenant e espaço vêm da sessão (requireFinance), nunca do body.
 */
export const hourlyBillingSettingsSchema = z
  .object({
    /** Rascunho mensal automático. */
    enabled: z.boolean().optional(),
    /** Com o rascunho, também finaliza e lança a conta a receber. */
    autoInvoice: z.boolean().optional(),
    projectHourlyRateCents: defaultRateCents.optional(),
    ticketHourlyRateCents: defaultRateCents.optional(),
  })
  .strict()
  .refine(
    (v) =>
      v.enabled !== undefined ||
      v.autoInvoice !== undefined ||
      v.projectHourlyRateCents !== undefined ||
      v.ticketHourlyRateCents !== undefined,
    { message: "Nada para alterar." },
  );

export type HourlyBillingSettingsInput = z.infer<
  typeof hourlyBillingSettingsSchema
>;

export const projectBillingListSchema = z.object({ clientId: id });

export const projectBillingModelSchema = z.object({
  billingModel: z.enum(["HOURLY", "FIXED_PRICE", "HYBRID"]),
});

export const taskAdditionalBillingSchema = z.object({
  authorized: z.boolean(),
});

export type ReportSection = z.infer<typeof reportSectionSchema>;
export type ExportFormat = z.infer<typeof exportFormatSchema>;
