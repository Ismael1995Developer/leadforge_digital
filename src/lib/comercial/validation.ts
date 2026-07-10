/**
 * Schemas Zod do módulo Comercial — fonte única para API e formulários.
 */

import { z } from "zod";

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

const optStr = (max = 255) =>
  z.preprocess(emptyToUndef, z.string().trim().max(max).optional());

/**
 * Valor monetário opcional ("" / inválido → undefined). Aceita texto
 * mascarado pt-BR (ex.: "1.234,56" — ver src/lib/currency.ts) ou um número
 * puro já convertido.
 */
const optNum = z.preprocess((v) => {
  if (v === "" || v === null || v === undefined) return undefined;
  const n =
    typeof v === "number"
      ? v
      : Number(String(v).replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? n : undefined;
}, z.number().nonnegative("Valor inválido").optional());

const checklistItem = z.object({
  text: z.string().trim().min(1).max(280),
  done: z.boolean(),
});

// ----------------------------- Serviço -----------------------------
const serviceObject = z.object({
  name: z.string().trim().min(2, "Informe o nome do serviço").max(180),
  category: optStr(120),
  type: z.preprocess(
    emptyToUndef,
    z
      .enum(["RECURRING", "SETUP", "ONE_OFF", "CONSULTING", "MAINTENANCE"])
      .optional(),
  ),
  recurrence: z.preprocess(
    emptyToUndef,
    z.enum(["MONTHLY", "BIWEEKLY", "QUARTERLY", "YEARLY"]).optional(),
  ),
  minPrice: optNum,
  idealPrice: optNum,
  premiumPrice: optNum,
  priceNote: optStr(180),
  description: optStr(5000),
  checklist: z.array(checklistItem).optional(),
  active: z.preprocess(
    (v) => (v === "" || v == null ? undefined : v),
    z.boolean().optional(),
  ),
  sourceUrl: optStr(500),
});

export const createServiceSchema = serviceObject;
export const updateServiceSchema = serviceObject.partial();

// ----------------------------- Combo -----------------------------
const comboObject = z.object({
  name: z.string().trim().min(2, "Informe o nome do combo").max(180),
  audience: optStr(180),
  level: optStr(80),
  type: z.preprocess(
    emptyToUndef,
    z
      .enum(["RECURRING", "SETUP", "ONE_OFF", "CONSULTING", "MAINTENANCE"])
      .optional(),
  ),
  recurrence: z.preprocess(
    emptyToUndef,
    z.enum(["MONTHLY", "BIWEEKLY", "QUARTERLY", "YEARLY"]).optional(),
  ),
  minPrice: optNum,
  idealPrice: optNum,
  premiumPrice: optNum,
  setupPrice: optNum,
  priceNote: optStr(180),
  description: optStr(5000),
  status: z.preprocess(
    emptyToUndef,
    z.enum(["ACTIVE", "ANALYSIS", "ARCHIVED"]).optional(),
  ),
  serviceIds: z.array(z.string().min(1)).optional(),
  sourceUrl: optStr(500),
});

export const createComboSchema = comboObject;
export const updateComboSchema = comboObject.partial();

export type ServiceCreateInput = z.infer<typeof createServiceSchema>;
export type ServiceUpdateInput = z.infer<typeof updateServiceSchema>;
export type ComboCreateInput = z.infer<typeof createComboSchema>;
export type ComboUpdateInput = z.infer<typeof updateComboSchema>;
