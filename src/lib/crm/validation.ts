/**
 * Schemas Zod do módulo CRM — fonte única para API e formulário.
 */

import { z } from "zod";

const DEAL_STAGE_VALUES = [
  "NEW_LEAD",
  "CONTACTED",
  "DIAGNOSIS",
  "PROPOSAL_SENT",
  "NEGOTIATION",
  "WON",
  "LOST",
] as const;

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

const optNum = z.preprocess((v) => {
  if (v === "" || v === null || v === undefined) return undefined;
  const n =
    typeof v === "number"
      ? v
      : Number(String(v).replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? n : undefined;
}, z.number().nonnegative("Valor inválido").optional());

const dealObject = z.object({
  title: z.string().trim().min(2, "Informe um título").max(200),
  clientId: optStr(40),
  stage: z.preprocess(emptyToUndef, z.enum(DEAL_STAGE_VALUES).optional()),
  estimatedValue: optNum,
  budgetMonthly: optNum,
  source: optStr(120),
  interest: optStr(200),
  nextAction: optStr(280),
  nextActionAt: optDate,
  lossReason: optStr(280),
});

export const createDealSchema = dealObject;
export const updateDealSchema = dealObject.partial();

export const moveDealSchema = z.object({
  stage: z.enum(DEAL_STAGE_VALUES),
  position: z.number().int().nonnegative(),
});

export type DealCreateInput = z.infer<typeof createDealSchema>;
export type DealUpdateInput = z.infer<typeof updateDealSchema>;
export type DealMoveInput = z.infer<typeof moveDealSchema>;
