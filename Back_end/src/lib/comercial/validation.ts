/**
 * Schemas Zod do módulo Comercial — fonte única para API e formulários.
 */

import { z } from "zod";
import {
  BILLING_TYPES,
  NATURE_BILLING_TYPES,
  NATURE_RECURRENCE_MODE,
  type BillingType as BillingTypeValue,
  type ServiceNature as NatureValue,
} from "@backend/lib/precifica/catalogo-types";

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

const optStr = (max = 255) =>
  z.preprocess(emptyToUndef, z.string().trim().max(max).optional());

/**
 * Valor monetário opcional ("" / inválido → undefined). Aceita texto
 * mascarado pt-BR (ex.: "1.234,56" — ver Back_end/src/lib/currency.ts) ou um número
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

/** Número decimal simples (horas) — aceita "8" ou "8,5". */
const optDecimal = z.preprocess((v) => {
  if (v === "" || v === null || v === undefined) return undefined;
  const n = typeof v === "number" ? v : Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : undefined;
}, z.number().nonnegative("Valor inválido").optional());

const optPositiveDecimal = z.preprocess((v) => {
  if (v === "" || v === null || v === undefined) return undefined;
  const n = typeof v === "number" ? v : Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : undefined;
}, z.number().positive("A quantidade deve ser maior que zero.").optional());

/** Inteiro não-negativo opcional (dias, alterações). */
const optInt = z.preprocess((v) => {
  if (v === "" || v === null || v === undefined) return undefined;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : undefined;
}, z.number().int().nonnegative("Valor inválido").optional());

const checklistItem = z.object({
  text: z.string().trim().min(1).max(280),
  done: z.boolean(),
});

// ---- Componentes e adicionais do serviço (Precifica Fase 2) ----
const serviceComponentSchema = z.object({
  name: z.string().trim().min(1, "Informe o nome").max(180),
  kind: z.enum(["HOURS", "UNIT", "RECURRING", "YEARLY"]),
  hours: optDecimal,
  unitPrice: optNum,
  defaultQuantity: optInt,
  technicalAreaId: optStr(50),
  consolidatable: z.preprocess(
    (v) => (v === "" || v == null ? undefined : v),
    z.boolean().optional(),
  ),
});

const serviceAddonSchema = z.object({
  name: z.string().trim().min(1, "Informe o nome").max(180),
  price: optNum,
  hours: optDecimal,
  recurring: z.preprocess(
    (v) => (v === "" || v == null ? undefined : v),
    z.boolean().optional(),
  ),
});

const externalAddonLinkSchema = z.object({
  externalAddonId: z.string().trim().min(1),
  saleMode: z.enum(["INCLUDED", "OPTIONAL"]),
  quantity: optPositiveDecimal,
});

// ----------------------------- Serviço -----------------------------
const NATURES = ["AVULSO", "RECORRENTE", "HIBRIDO", "PERSONALIZADO"] as const;

const serviceObject = z.object({
  name: z.string().trim().min(2, "Informe o nome do serviço").max(180),
  category: optStr(120),
  // `type` (ServiceType legado) NÃO é aceito do cliente — é DERIVADO de
  // `nature`+`recurrence` no repositório (ver toServiceData em repository.ts).
  nature: z.preprocess(emptyToUndef, z.enum(NATURES).optional()),
  recurrence: z.preprocess(
    emptyToUndef,
    z
      .enum(["MONTHLY", "BIWEEKLY", "QUARTERLY", "SEMIANNUAL", "YEARLY"])
      .optional(),
  ),
  minPrice: optNum,
  idealPrice: optNum,
  premiumPrice: optNum,
  priceOverrideReason: optStr(500),
  description: optStr(5000),
  checklist: z.array(checklistItem).optional(),
  active: z.preprocess(
    (v) => (v === "" || v == null ? undefined : v),
    z.boolean().optional(),
  ),
  sourceUrl: optStr(500),
  // ---- LeadForge Precifica (Fase 2): campos do motor (todos opcionais) ----
  categoryId: optStr(50),
  technicalAreaId: optStr(50),
  complexityId: optStr(50),
  slaId: optStr(50),
  billingType: z.preprocess(
    emptyToUndef,
    z
      .enum(BILLING_TYPES as [BillingTypeValue, ...BillingTypeValue[]])
      .optional(),
  ),
  internalDescription: optStr(5000),
  commercialDescription: optStr(5000),
  defaultHours: optDecimal,
  standardDeliveryDays: optInt,
  minimumDeliveryDays: optInt,
  includedRevisions: optInt,
  directCosts: optNum,
  // ---- Precifica Fase 4: faixa de mercado (§10, opcional/informativo) ----
  marketMinPrice: optNum,
  marketAvgPrice: optNum,
  marketMaxPrice: optNum,
  // ---- Componentes e adicionais (Fase 2, §9 / §8 opcionais) ----
  components: z.array(serviceComponentSchema).optional(),
  addons: z.array(serviceAddonSchema).optional(),
  externalAddons: z.array(externalAddonLinkSchema).optional(),
});

/**
 * Coerência natureza × recorrência × modelo de cobrança (§1 do spec) — impede
 * as combinações contraditórias que motivaram a mudança (ex.: "Recorrente" +
 * "Sem recorrência" + "Mensalidade" coexistindo). Roda em create e em update
 * (parcial) — se `nature` não vier no payload, nenhuma checagem dispara.
 */
function checkNatureCoherence(
  data: { nature?: NatureValue; recurrence?: unknown; billingType?: unknown },
  ctx: z.RefinementCtx,
) {
  if (!data.nature) return;
  const mode = NATURE_RECURRENCE_MODE[data.nature];
  if (mode === "locked-empty" && data.recurrence) {
    ctx.addIssue({
      code: "custom",
      path: ["recurrence"],
      message: "Serviço avulso não deve ter periodicidade.",
    });
  }
  if (mode === "required" && !data.recurrence) {
    ctx.addIssue({
      code: "custom",
      path: ["recurrence"],
      message: "Informe a periodicidade para um serviço recorrente/híbrido.",
    });
  }
  if (data.billingType) {
    const allowed = NATURE_BILLING_TYPES[data.nature];
    if (!allowed.includes(data.billingType as BillingTypeValue)) {
      ctx.addIssue({
        code: "custom",
        path: ["billingType"],
        message: "Modelo de cobrança incompatível com a natureza do serviço.",
      });
    }
  }
}

export const createServiceSchema =
  serviceObject.superRefine(checkNatureCoherence);
export const updateServiceSchema = serviceObject
  .partial()
  .superRefine(checkNatureCoherence);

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
    z
      .enum(["MONTHLY", "BIWEEKLY", "QUARTERLY", "SEMIANNUAL", "YEARLY"])
      .optional(),
  ),
  minPrice: optNum,
  idealPrice: optNum,
  premiumPrice: optNum,
  setupPrice: optNum,
  priceNote: optStr(180),
  // ---- Precifica Fase 5: combo automático (§11) ----
  autoPricing: z.preprocess(
    (v) => (v === "" || v == null ? undefined : v),
    z.boolean().optional(),
  ),
  discountType: z.preprocess(
    emptyToUndef,
    z.enum(["NONE", "PERCENT", "FIXED"]).optional(),
  ),
  discountValue: optNum,
  description: optStr(5000),
  status: z.preprocess(
    emptyToUndef,
    z.enum(["ACTIVE", "ANALYSIS", "ARCHIVED"]).optional(),
  ),
  serviceIds: z.array(z.string().min(1)).optional(),
  // Itens com quantidade (Precifica Fase 2, §19). Tem precedência sobre
  // serviceIds quando presente.
  items: z
    .array(
      z.object({
        serviceId: z.string().min(1),
        quantity: optInt,
        limits: optStr(300),
      }),
    )
    .optional(),
  externalAddons: z.array(externalAddonLinkSchema).optional(),
  sourceUrl: optStr(500),
});

export const createComboSchema = comboObject;
export const updateComboSchema = comboObject.partial();

export type ServiceCreateInput = z.infer<typeof createServiceSchema>;
export type ServiceUpdateInput = z.infer<typeof updateServiceSchema>;
export type ComboCreateInput = z.infer<typeof createComboSchema>;
export type ComboUpdateInput = z.infer<typeof updateComboSchema>;

// ----------------------------- Simulação de combo (Fase 5) -----------------------------
export const comboSimulationSchema = z.object({
  items: z.array(
    z.object({
      serviceId: z.string().min(1),
      quantity: optInt,
    }),
  ),
  discountType: z.preprocess(
    emptyToUndef,
    z.enum(["NONE", "PERCENT", "FIXED"]).optional(),
  ),
  discountValue: optNum,
  externalAddons: z.array(externalAddonLinkSchema).optional(),
});
export type ComboSimulationApiInput = z.infer<typeof comboSimulationSchema>;
