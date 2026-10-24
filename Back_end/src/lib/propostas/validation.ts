/**
 * Schemas Zod do módulo Propostas.
 */

import { z } from "zod";
import { simulationSchema } from "@backend/lib/precifica/simulacao-schema";
import {
  billingPlanMonthSchema,
  proposalBillingPlanV2StateSchema,
} from "./billing-plan";
import { commercialTermsV2Schema } from "./commercial-terms";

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

// dealId NÃO usa optStr: precisa distinguir "" (limpar o vínculo, ex.: ao
// trocar de Negócio pra Cliente direto no form) de "campo não enviado"
// (undefined, ex.: o PATCH de mudança de status só manda { status }).
const dealIdField = z.preprocess(
  (v) => (typeof v === "string" ? v.trim() : v),
  z.string().max(40).optional(),
);

/**
 * Uma linha da proposta (Fase 9 — antes só dava pra escolher 1 serviço OU 1
 * combo por proposta, validateSingleSolution abaixo forçava count === 1).
 * `refId` sempre aponta pra um Service/Combo real do catálogo do espaço — o
 * repositório re-resolve nome/descrição/preço de lá (snapshot), então price/
 * description/billingType aqui são só OVERRIDES opcionais (preço negociado,
 * texto ajustado); omitidos, o backend usa o valor do catálogo.
 */
const proposalItemLineSchema = z.object({
  kind: z.enum(["service", "combo", "addon"]),
  refId: z.string().trim().min(1).max(40),
  quantity: z.coerce.number().int().min(1).max(999).optional(),
  price: z.preprocess(
    emptyToUndef,
    z.coerce.number().min(0).max(9_999_999).optional(),
  ),
  description: optStr(2000),
  billingType: z.preprocess(
    emptyToUndef,
    z.enum(["RECURRING", "ONE_TIME"]).optional(),
  ),
});

const proposalObject = z.object({
  title: z.string().trim().min(2, "Informe um título").max(200),
  clientId: optStr(40),
  dealId: dealIdField,
  items: z.array(proposalItemLineSchema).max(50).optional(),
  discount: z.preprocess((v) => {
    if (v === "" || v === null || v === undefined) return undefined;
    const n =
      typeof v === "number"
        ? v
        : Number(String(v).replace(/\./g, "").replace(",", "."));
    return Number.isFinite(n) ? n : undefined;
  }, z.number().min(0).max(100, "O desconto não pode ultrapassar 100%").optional()),
  // Cadência de cobrança do recorrente (sem BIWEEKLY — não é baseada em
  // meses). undefined/null = mensal.
  billingCadence: z.preprocess(
    emptyToUndef,
    z.enum(["MONTHLY", "QUARTERLY", "SEMIANNUAL", "YEARLY"]).optional(),
  ),
  billingPlanVersion: z.preprocess(
    emptyToUndef,
    z.literal(2).nullable().optional(),
  ),
  contractTermMonths: billingPlanMonthSchema.nullable().optional(),
  recurringCadenceMonths: billingPlanMonthSchema.nullable().optional(),
  setupInstallmentCount: billingPlanMonthSchema.nullable().optional(),
  setupInstallmentCadenceMonths: billingPlanMonthSchema.nullable().optional(),
  commercialTermsSnapshot: commercialTermsV2Schema.nullable().optional(),
  validUntil: optDate,
  notes: optStr(5000),
  status: z.preprocess(
    emptyToUndef,
    z
      .enum(["DRAFT", "SENT", "VIEWED", "ACCEPTED", "REJECTED", "EXPIRED"])
      .optional(),
  ),
});

function requireAtLeastOneItem(
  items: z.infer<typeof proposalItemLineSchema>[] | undefined,
  ctx: z.RefinementCtx,
) {
  if (!items || items.length === 0) {
    ctx.addIssue({
      code: "custom",
      path: ["items"],
      message: "Adicione pelo menos um servi\u00e7o",
    });
  }
}

const V2_DETAIL_FIELDS = [
  "contractTermMonths",
  "recurringCadenceMonths",
  "setupInstallmentCount",
  "setupInstallmentCadenceMonths",
  "commercialTermsSnapshot",
] as const;

function validateV2Fields(
  value: Partial<z.infer<typeof proposalObject>>,
  ctx: z.RefinementCtx,
  allowPartialWithoutVersion: boolean,
) {
  if (value.billingPlanVersion === 2) {
    const result = proposalBillingPlanV2StateSchema.safeParse({
      billingPlanVersion: value.billingPlanVersion,
      contractTermMonths: value.contractTermMonths,
      recurringCadenceMonths: value.recurringCadenceMonths,
      setupInstallmentCount: value.setupInstallmentCount,
      setupInstallmentCadenceMonths: value.setupInstallmentCadenceMonths,
      commercialTermsSnapshot: value.commercialTermsSnapshot,
    });
    if (!result.success) {
      for (const issue of result.error.issues) {
        ctx.addIssue({
          code: "custom",
          path: issue.path,
          message: issue.message,
        });
      }
    }
    return;
  }

  const hasV2Details = V2_DETAIL_FIELDS.some((field) => value[field] != null);
  if (value.billingPlanVersion === null && hasV2Details) {
    ctx.addIssue({
      code: "custom",
      path: ["billingPlanVersion"],
      message: "Limpe todos os campos comerciais v2 para voltar ao fluxo v1",
    });
    return;
  }
  if (hasV2Details && !allowPartialWithoutVersion) {
    ctx.addIssue({
      code: "custom",
      path: ["billingPlanVersion"],
      message: "Campos comerciais v2 exigem billingPlanVersion = 2",
    });
  }
}

export const createProposalSchema = proposalObject.superRefine((value, ctx) => {
  requireAtLeastOneItem(value.items, ctx);
  validateV2Fields(value, ctx, false);
});
export const updateProposalSchema = proposalObject
  .partial()
  .superRefine((value, ctx) => {
    // Re-sele\u00e7\u00e3o s\u00f3 quando `items` \u00e9 enviado (PATCH parcial) \u2014 mas, se
    // enviado, n\u00e3o pode esvaziar a proposta (mesma regra do create).
    if (value.items !== undefined) requireAtLeastOneItem(value.items, ctx);
    validateV2Fields(value, ctx, value.billingPlanVersion === undefined);
  });

export type ProposalCreateInput = z.infer<typeof createProposalSchema>;
export type ProposalUpdateInput = z.infer<typeof updateProposalSchema>;
export type ProposalItemLine = z.infer<typeof proposalItemLineSchema>;

/**
 * Gera proposta a partir de uma simulação (Fase 4) — compartilhado entre
 * /api/painel/propostas/from-quote e /api/machine/propostas (Fase 11), que só
 * acrescenta "space" por não ter cookie de sessão pra resolver o espaço ativo.
 */
export const createProposalFromQuoteSchema = z.object({
  title: z.string().trim().min(2, "Informe um título").max(200),
  dealId: z.string().max(40).optional(),
  sim: simulationSchema,
});
export type ProposalFromQuoteInput = z.infer<
  typeof createProposalFromQuoteSchema
>;
