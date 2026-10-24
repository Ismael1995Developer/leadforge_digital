/**
 * Schemas Zod do módulo de Campanhas — fonte única para API e formulários.
 */

import { z } from "zod";

const PLATFORMS = ["FACEBOOK", "GOOGLE"] as const;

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

const money = z.preprocess((v) => {
  if (v === "" || v === null || v === undefined) return undefined;
  const n =
    typeof v === "number"
      ? v
      : Number(String(v).replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? n : undefined;
}, z.number().nonnegative("Valor inválido").optional());

const intNonNeg = z.preprocess((v) => {
  if (v === "" || v === null || v === undefined) return 0;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
}, z.number().int().nonnegative());

const moneyReq = z.preprocess((v) => {
  if (v === "" || v === null || v === undefined) return 0;
  const n =
    typeof v === "number"
      ? v
      : Number(String(v).replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? n : 0;
}, z.number().nonnegative());

export const periodSchema = z.object({
  periodYear: z.coerce.number().int().min(2000).max(2100),
  periodMonth: z.coerce.number().int().min(1).max(12),
});

const campaignObject = z.object({
  clientId: z.string().min(1, "Selecione um cliente"),
  platform: z.enum(PLATFORMS),
  name: z.string().trim().min(2, "Informe o nome do anúncio").max(200),
  campaignType: optStr(120),
  objective: optStr(120),
  funnelStage: optStr(20),
  audienceGroup: optStr(20),
  kpiPrincipal: optStr(40),
  dailyBudget: money,
  periodYear: z.coerce.number().int().min(2000).max(2100),
  periodMonth: z.coerce.number().int().min(1).max(12),
  startDate: optDate,
  endDate: optDate,
  active: z.preprocess((v) => {
    if (typeof v === "string") return v === "true" || v === "on";
    return v;
  }, z.boolean().optional()),
  notes: optStr(1000),
});

export const createCampaignSchema = campaignObject;
export const updateCampaignSchema = campaignObject.partial();

export const budgetSchema = z.object({
  clientId: z.string().min(1, "Selecione um cliente"),
  periodYear: z.coerce.number().int().min(2000).max(2100),
  periodMonth: z.coerce.number().int().min(1).max(12),
  totalBudget: moneyReq,
  facebookBudget: moneyReq,
  googleBudget: moneyReq,
  notes: optStr(1000),
});

/** Um dia da grade do diário. */
export const dailyEntrySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida"),
  spend: moneyReq,
  impressions: intNonNeg,
  clicks: intNonNeg,
  visits: intNonNeg,
  carts: intNonNeg,
  conversions: intNonNeg,
  conversionValue: moneyReq,
  costOfSales: moneyReq,
});

/** Metas de performance do cliente (semáforo). */
export const goalsSchema = z.object({
  clientId: z.string().min(1, "Selecione um cliente"),
  ctrBom: moneyReq,
  ctrOtimo: moneyReq,
  cpcBom: moneyReq,
  cpcOtimo: moneyReq,
  cpmBom: moneyReq,
  cpmOtimo: moneyReq,
  cpaBom: moneyReq,
  cpaOtimo: moneyReq,
  notes: optStr(1000),
});

/** Salvamento em lote da grade do diário. */
export const dailyEntriesUpsertSchema = z.object({
  entries: z.array(dailyEntrySchema).max(31),
});

export type CampaignCreateInput = z.infer<typeof createCampaignSchema>;
export type CampaignUpdateInput = z.infer<typeof updateCampaignSchema>;
export type BudgetInput = z.infer<typeof budgetSchema>;
export type DailyEntryInput = z.infer<typeof dailyEntrySchema>;
export type DailyEntriesUpsertInput = z.infer<typeof dailyEntriesUpsertSchema>;
export type GoalsInput = z.infer<typeof goalsSchema>;
