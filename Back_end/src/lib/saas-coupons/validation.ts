/**
 * Entrada dos cupons do SaaS (Feature-020.4). A criação tem os padrões; a
 * edição NÃO tem (o que não veio não muda) e o servidor revalida o resultado
 * inteiro com o schema de criação.
 */

import { z } from "zod";
import { RECOVERY_REASONS } from "../saas-recovery/detect";
import { normalizeCouponCode } from "./evaluate";

const code = z
  .string()
  .transform(normalizeCouponCode)
  .pipe(z.string().regex(/^[A-Z0-9_-]{3,30}$/, "código inválido"));

const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !/[\u0000-\u001F]/.test(v), { message: "texto inválido" });

const isoDate = z.string().datetime({ offset: true });

const raw = {
  code,
  description: text(200).nullable(),
  discountType: z.enum(["PERCENT", "FIXED"]),
  discountValue: z.number().int().min(1).max(10_000_000),
  packages: z.array(z.enum(["free", "plus", "premium"])).max(3),
  products: z.array(z.enum(["leadforge_flow", "erp_juridico"])).max(2),
  durationCycles: z.number().int().min(1).max(24),
  validFrom: isoDate.nullable(),
  validUntil: isoDate.nullable(),
  usageLimit: z.number().int().min(1).max(1_000_000).nullable(),
  status: z.enum(["ACTIVE", "PAUSED"]),
  /** Motivo de recuperação a que o cupom serve (remarketing); nulo = cupom comum. */
  remarketingReason: z.enum(RECOVERY_REASONS).nullable(),
};

interface Shape {
  discountType?: "PERCENT" | "FIXED";
  discountValue?: number;
  validFrom?: string | null;
  validUntil?: string | null;
}

function refineShape(v: Shape, ctx: z.RefinementCtx) {
  if (v.discountType === "PERCENT" && v.discountValue !== undefined) {
    if (v.discountValue < 1 || v.discountValue > 90) {
      ctx.addIssue({
        code: "custom",
        path: ["discountValue"],
        message: "o percentual vai de 1 a 90",
      });
    }
  }
  if (
    v.validFrom &&
    v.validUntil &&
    new Date(v.validUntil).getTime() <= new Date(v.validFrom).getTime()
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["validUntil"],
      message: "o fim precisa ser depois do início",
    });
  }
}

export const couponCreateSchema = z
  .object({
    code: raw.code,
    description: raw.description.optional(),
    discountType: raw.discountType,
    discountValue: raw.discountValue,
    packages: raw.packages.default([]),
    products: raw.products.default([]),
    durationCycles: raw.durationCycles.default(1),
    validFrom: raw.validFrom.optional(),
    validUntil: raw.validUntil.optional(),
    usageLimit: raw.usageLimit.optional(),
    status: raw.status.default("ACTIVE"),
    remarketingReason: raw.remarketingReason.optional(),
  })
  .strict()
  .superRefine(refineShape);

export const couponUpdateSchema = z
  .object({
    code: raw.code.optional(),
    description: raw.description.optional(),
    discountType: raw.discountType.optional(),
    discountValue: raw.discountValue.optional(),
    packages: raw.packages.optional(),
    products: raw.products.optional(),
    durationCycles: raw.durationCycles.optional(),
    validFrom: raw.validFrom.optional(),
    validUntil: raw.validUntil.optional(),
    usageLimit: raw.usageLimit.optional(),
    status: raw.status.optional(),
    remarketingReason: raw.remarketingReason.optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: "nada para alterar" })
  .superRefine(refineShape);

/** Simulação: o servidor lê o preço da oferta publicada, o corpo só escolhe. */
export const couponSimulateSchema = z
  .object({
    code: raw.code,
    productKey: z.enum(["leadforge_flow", "erp_juridico"]),
    packageCode: z.enum(["free", "plus", "premium"]),
    billingCycle: z.enum(["monthly", "yearly"]),
  })
  .strict();

export const couponIdSchema = z
  .string()
  .trim()
  .regex(/^[a-z0-9]{20,32}$/);

export type CouponCreate = z.infer<typeof couponCreateSchema>;
export type CouponUpdate = z.infer<typeof couponUpdateSchema>;
export type CouponSimulate = z.infer<typeof couponSimulateSchema>;
