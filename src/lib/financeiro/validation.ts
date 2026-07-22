/**
 * Schemas Zod do módulo Financeiro.
 */

import { z } from "zod";

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

const optStr = (max = 255) =>
  z.preprocess(emptyToUndef, z.string().trim().max(max).optional());

const optDate = z.preprocess(
  emptyToUndef,
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida")
    .optional(),
);

/** Data obrigatória YYYY-MM-DD. */
const reqDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Informe a data de vencimento");

/** Valor obrigatório (> 0). Aceita texto mascarado pt-BR (ex.: "1.234,56"). */
const reqNum = z.preprocess((v) => {
  if (typeof v === "string")
    return Number(v.replace(/\./g, "").replace(",", "."));
  return v;
}, z.number().positive("Informe um valor válido"));

const invoiceObject = z.object({
  type: z.preprocess(
    emptyToUndef,
    z.enum(["RECEIVABLE", "PAYABLE"]).optional(),
  ),
  description: z.string().trim().min(2, "Informe a descrição").max(200),
  amount: reqNum,
  dueDate: reqDate,
  clientId: optStr(40),
  recurring: z.preprocess(
    (v) => (v === "" || v == null ? undefined : v),
    z.boolean().optional(),
  ),
  // Cadência entre ocorrências recorrentes (sem BIWEEKLY — não é baseada em
  // meses, e nunca é usada como cadência de cobrança de Proposta/Financeiro).
  recurrenceCadence: z.preprocess(
    emptyToUndef,
    z.enum(["MONTHLY", "QUARTERLY", "SEMIANNUAL", "YEARLY"]).optional(),
  ),
  status: z.preprocess(
    emptyToUndef,
    z.enum(["PENDING", "PAID", "CANCELLED"]).optional(),
  ),
  paidAt: optDate,
  category: optStr(120),
  notes: optStr(2000),
  // Classificação comercial da linha (Fase 9 — §16). Opcional — origens
  // automáticas (proposta, renovação) já preenchem; lançamentos manuais de
  // verba de mídia/custo de terceiro usam este seletor no formulário.
  lineType: z.preprocess(
    emptyToUndef,
    z
      .enum([
        "SETUP",
        "RECURRING_FEE",
        "MEDIA_BUDGET",
        "THIRD_PARTY_COST",
        "RENEWAL",
      ])
      .optional(),
  ),
});

export const createInvoiceSchema = invoiceObject;
// No update tudo é opcional (inclusive valor/vencimento/descrição).
export const updateInvoiceSchema = invoiceObject.partial();

export type InvoiceCreateInput = z.infer<typeof createInvoiceSchema>;
export type InvoiceUpdateInput = z.infer<typeof updateInvoiceSchema>;
