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

export const cancelBillingRunSchema = z.object({
  reason: z.preprocess(emptyToUndef, z.string().trim().max(500).optional()),
});

export const invoiceBillingRunSchema = z.object({
  dueDate: localDate,
});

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

export const monthlyDraftSettingSchema = z.object({
  enabled: z.boolean(),
});

export const projectBillingListSchema = z.object({ clientId: id });

export const projectBillingModelSchema = z.object({
  billingModel: z.enum(["HOURLY", "FIXED_PRICE", "HYBRID"]),
});

export const taskAdditionalBillingSchema = z.object({
  authorized: z.boolean(),
});

export type ReportSection = z.infer<typeof reportSectionSchema>;
export type ExportFormat = z.infer<typeof exportFormatSchema>;
