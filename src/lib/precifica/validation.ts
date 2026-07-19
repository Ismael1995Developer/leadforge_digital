/**
 * Schemas Zod do módulo LeadForge Precifica (Fase 1) — fonte única para API e
 * formulários. Percentuais são recebidos como FRAÇÃO (0-1) já convertida pela
 * UI, exceto onde indicado.
 */

import { z } from "zod";

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

const optStr = (max = 255) =>
  z.preprocess(emptyToUndef, z.string().trim().max(max).optional());

/** Número monetário/decimal (aceita "1.234,56" pt-BR ou número puro). */
const num = z.preprocess((v) => {
  if (v === "" || v === null || v === undefined) return undefined;
  const n =
    typeof v === "number"
      ? v
      : Number(String(v).replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? n : undefined;
}, z.number());

/** Fração 0-1 (percentual já dividido por 100 pela UI). */
const fraction = z.preprocess(
  (v) => {
    if (v === "" || v === null || v === undefined) return undefined;
    const n = typeof v === "number" ? v : Number(String(v).replace(",", "."));
    return Number.isFinite(n) ? n : undefined;
  },
  z.number().min(0, "Não pode ser negativo").max(1, "Use fração entre 0 e 1"),
);

const optDate = z.preprocess(
  emptyToUndef,
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida")
    .optional(),
);

// --------------------------- Parâmetros globais ---------------------------
export const pricingSettingsSchema = z.object({
  productiveHoursMonth: num.pipe(
    z.number().nonnegative("Horas não podem ser negativas"),
  ),
  defaultMargin: fraction,
  minimumMargin: fraction,
  operationalReserve: fraction,
  defaultTaxRate: fraction,
  defaultCommission: fraction,
  roundingRule: z.preprocess(
    (v) => (v === "" || v == null ? undefined : Number(v)),
    z.number().int().min(0).max(1000).optional(),
  ),
});

// --------------------------- Categoria de despesa ---------------------------
export const expenseCategorySchema = z.object({
  name: z.string().trim().min(2, "Informe o nome").max(120),
});

// --------------------------- Despesa ---------------------------
const expenseObject = z.object({
  categoryId: z.string().min(1, "Selecione a categoria"),
  name: z.string().trim().min(2, "Informe o nome da despesa").max(180),
  amount: num.pipe(z.number().nonnegative("Valor inválido")),
  periodicity: z.enum([
    "MONTHLY",
    "BIMONTHLY",
    "QUARTERLY",
    "SEMIANNUAL",
    "YEARLY",
    "ONCE",
  ]),
  kind: z.enum(["SHARED", "DIRECT", "REIMBURSABLE", "RESALE"]),
  startDate: optDate,
  endDate: optDate,
  active: z.preprocess(
    (v) => (v === "" || v == null ? undefined : v),
    z.boolean().optional(),
  ),
  notes: optStr(1000),
});

export const createExpenseSchema = expenseObject.refine(
  (d) => d.periodicity !== "YEARLY" || d.endDate != null || d.startDate != null,
  {
    message: "Custo anual precisa de data (renovação).",
    path: ["endDate"],
  },
);
export const updateExpenseSchema = expenseObject.partial();

// --------------------------- Área técnica ---------------------------
const technicalAreaObject = z.object({
  name: z.string().trim().min(2, "Informe o nome da área").max(120),
  technicalFactor: num.pipe(
    z.number().min(0.1, "Fator mínimo 0,1").max(10, "Fator máximo 10"),
  ),
  active: z.preprocess(
    (v) => (v === "" || v == null ? undefined : v),
    z.boolean().optional(),
  ),
});
export const createTechnicalAreaSchema = technicalAreaObject;
export const updateTechnicalAreaSchema = technicalAreaObject.partial();

// --------------------------- Forma de pagamento ---------------------------
const paymentMethodObject = z.object({
  name: z.string().trim().min(2, "Informe o nome").max(120),
  feePercentage: fraction,
  feeFixed: num.pipe(z.number().nonnegative("Valor inválido")),
  maxInstallments: z.preprocess(
    (v) => (v === "" || v == null ? undefined : Number(v)),
    z.number().int().min(1).max(48),
  ),
  settlementDays: z.preprocess(
    (v) => (v === "" || v == null ? undefined : Number(v)),
    z.number().int().min(0).max(365),
  ),
  feePolicy: z.enum(["PASS_ON", "ABSORB", "PARTIAL"]),
  active: z.preprocess(
    (v) => (v === "" || v == null ? undefined : v),
    z.boolean().optional(),
  ),
});
export const createPaymentMethodSchema = paymentMethodObject;
export const updatePaymentMethodSchema = paymentMethodObject.partial();

export type PricingSettingsInput = z.infer<typeof pricingSettingsSchema>;
export type ExpenseCategoryInput = z.infer<typeof expenseCategorySchema>;
export type ExpenseCreateInput = z.infer<typeof createExpenseSchema>;
export type ExpenseUpdateInput = z.infer<typeof updateExpenseSchema>;
export type TechnicalAreaCreateInput = z.infer<
  typeof createTechnicalAreaSchema
>;
export type TechnicalAreaUpdateInput = z.infer<
  typeof updateTechnicalAreaSchema
>;
export type PaymentMethodCreateInput = z.infer<
  typeof createPaymentMethodSchema
>;
export type PaymentMethodUpdateInput = z.infer<
  typeof updatePaymentMethodSchema
>;
