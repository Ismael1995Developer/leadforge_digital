/** Entradas dos convênios (Feature-078): painel e cliente. */

import { z } from "zod";

import { normalizeCouponCode } from "../saas-coupons/evaluate";
import {
  AGREEMENT_CATEGORIES,
  AGREEMENT_STATUSES,
  DISPLAY_STATUSES,
  agreementProfileSchema,
} from "./profile";
import { agreementRulesSchema } from "./rules";

const CODE = /^[A-Z0-9_-]{3,30}$/;

/** Código vindo de URL, cookie ou corpo. Fora do formato = `null`. */
export function normalizeAgreementCode(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 60) return null;
  const code = normalizeCouponCode(raw);
  return CODE.test(code) ? code : null;
}

const code = z
  .string()
  .max(60)
  .transform(normalizeCouponCode)
  .pipe(z.string().regex(CODE, "código inválido"));

const isoDate = z.string().datetime({ offset: true });
const text = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((v) => !/[\u0000-\u001F]/.test(v), { message: "texto inválido" });

const raw = {
  partnerName: text(2, 120),
  rules: agreementRulesSchema,
  approvalMode: z.enum(["auto", "discount_after_approval"]),
  validFrom: isoDate.nullable(),
  validUntil: isoDate.nullable(),
  usageLimit: z.number().int().min(1).max(1_000_000).nullable(),
};

function window(
  v: { validFrom?: string | null; validUntil?: string | null },
  ctx: z.RefinementCtx,
) {
  if (
    v.validFrom &&
    v.validUntil &&
    new Date(v.validUntil) <= new Date(v.validFrom)
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["validUntil"],
      message: "O fim precisa ser depois do início.",
    });
  }
}

/** Produto fixo nesta fase: só o LegisPro tem teste enxuto e checkout próprio. */
export const agreementCreateSchema = z
  .object({
    code,
    partnerName: raw.partnerName,
    rules: raw.rules,
    approvalMode: raw.approvalMode.default("discount_after_approval"),
    validFrom: raw.validFrom.default(null),
    validUntil: raw.validUntil.default(null),
    usageLimit: raw.usageLimit.default(null),
    status: z.enum(["NEGOTIATION", "ACTIVE"]).default("ACTIVE"),
    profile: agreementProfileSchema.default({}),
  })
  .strict()
  .superRefine(window);

/** O código não muda. Editar vale só para novas adesões. */
export const agreementUpdateSchema = z
  .object({
    partnerName: raw.partnerName.optional(),
    rules: raw.rules.optional(),
    approvalMode: raw.approvalMode.optional(),
    validFrom: raw.validFrom.optional(),
    validUntil: raw.validUntil.optional(),
    usageLimit: raw.usageLimit.optional(),
    status: z.enum(AGREEMENT_STATUSES).optional(),
    profile: agreementProfileSchema.optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: "nada para alterar" });

const identity = {
  nome: z.string().max(160).optional(),
  oab: z.string().max(20).optional(),
  uf: z.string().max(2).optional(),
  cpf: z.string().max(20).optional(),
};

/** Dados do cliente para aderir. A forma fina é conferida em `identity.ts`. */
export const agreementJoinSchema = z
  .object({ codigo: code, ...identity })
  .strict();

export const redemptionFilterSchema = z
  .object({
    status: z.enum(["pending", "approved", "rejected"]).optional(),
    convenio: z
      .string()
      .regex(/^[a-z0-9]{20,32}$/)
      .optional(),
  })
  .strict();

/** Número achado pelo Master no cadastro oficial, só para comparar o HMAC. */
export const redemptionCheckSchema = z
  .object({ oab: identity.oab, cpf: identity.cpf })
  .strict();

const reason = text(5, 300);
export const redemptionRejectSchema = z.object({ reason }).strict();
export const redemptionBenefitSchema = z
  .object({ active: z.boolean(), reason })
  .strict();

/** Filtros dos indicadores e da exportação (Feature-079). */
export const agreementResultsQuerySchema = z
  .object({
    dias: z.enum(["30", "90", "365"]).optional(),
    convenio: z
      .string()
      .regex(/^[a-z0-9]{20,32}$/)
      .optional(),
    categoria: z.enum(AGREEMENT_CATEGORIES).optional(),
    situacao: z.enum(DISPLAY_STATUSES).optional(),
    formato: z.enum(["csv", "xlsx"]).optional(),
  })
  .strict();
export type AgreementResultsQuery = z.infer<typeof agreementResultsQuerySchema>;

export type AgreementCreate = z.infer<typeof agreementCreateSchema>;
export type AgreementUpdate = z.infer<typeof agreementUpdateSchema>;
export type AgreementJoin = z.infer<typeof agreementJoinSchema>;
