/**
 * Schemas Zod do módulo Propostas.
 */

import { z } from "zod";
import { simulationSchema } from "@/lib/precifica/simulacao-schema";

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

const proposalObject = z.object({
  title: z.string().trim().min(2, "Informe um título").max(200),
  clientId: optStr(40),
  dealId: dealIdField,
  serviceIds: z.array(z.string().min(1)).optional(),
  comboIds: z.array(z.string().min(1)).optional(),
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
  validUntil: optDate,
  notes: optStr(5000),
  status: z.preprocess(
    emptyToUndef,
    z
      .enum(["DRAFT", "SENT", "VIEWED", "ACCEPTED", "REJECTED", "EXPIRED"])
      .optional(),
  ),
});

function validateSingleSolution(
  value: { serviceIds?: string[]; comboIds?: string[] },
  ctx: z.RefinementCtx,
  required: boolean,
) {
  const count = (value.serviceIds?.length ?? 0) + (value.comboIds?.length ?? 0);
  if ((required && count !== 1) || (!required && count > 1)) {
    ctx.addIssue({
      code: "custom",
      path: ["serviceIds"],
      message: required
        ? "Selecione um servi\u00e7o ou um combo para esta proposta"
        : "Cada proposta pode ter apenas uma solu\u00e7\u00e3o principal",
    });
  }
}

export const createProposalSchema = proposalObject.superRefine((value, ctx) =>
  validateSingleSolution(value, ctx, true),
);
export const updateProposalSchema = proposalObject
  .partial()
  .superRefine((value, ctx) => {
    if (value.serviceIds !== undefined || value.comboIds !== undefined) {
      validateSingleSolution(value, ctx, true);
    }
  });

export type ProposalCreateInput = z.infer<typeof createProposalSchema>;
export type ProposalUpdateInput = z.infer<typeof updateProposalSchema>;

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
