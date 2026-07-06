/**
 * Schemas Zod do módulo Cartões de Crédito.
 */

import { z } from "zod";

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

const optStr = (max = 255) =>
  z.preprocess(emptyToUndef, z.string().trim().max(max).optional());

const optDay = z.preprocess((v) => {
  if (v === "" || v === null || v === undefined) return undefined;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : undefined;
}, z.number().int().min(1, "Dia 1–31").max(31, "Dia 1–31").optional());

const creditCardObject = z.object({
  name: z.string().trim().min(2, "Informe o nome do cartão").max(80),
  brand: optStr(40),
  lastDigits: z.preprocess(
    emptyToUndef,
    z
      .string()
      .trim()
      .regex(/^\d{4}$/, "Informe os 4 últimos dígitos")
      .optional(),
  ),
  closingDay: optDay,
  dueDay: optDay,
  active: z.preprocess(
    (v) => (v === "" || v == null ? undefined : v),
    z.boolean().optional(),
  ),
});

export const createCreditCardSchema = creditCardObject;
export const updateCreditCardSchema = creditCardObject.partial();

export type CreditCardCreateInput = z.infer<typeof createCreditCardSchema>;
export type CreditCardUpdateInput = z.infer<typeof updateCreditCardSchema>;
