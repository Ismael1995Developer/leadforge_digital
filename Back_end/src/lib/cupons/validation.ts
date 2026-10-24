/**
 * Schemas Zod do módulo Cupons.
 */

import { z } from "zod";

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

const optStr = (max = 255) =>
  z.preprocess(emptyToUndef, z.string().trim().max(max).optional());

const optNonNegNumber = z.preprocess((v) => {
  if (v === "" || v === null || v === undefined) return undefined;
  const n =
    typeof v === "number"
      ? v
      : Number(String(v).replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? n : undefined;
}, z.number().min(0).optional());

const optPositiveInt = z.preprocess((v) => {
  if (v === "" || v === null || v === undefined) return undefined;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : undefined;
}, z.number().int().min(1).optional());

const optDate = z.preprocess((v) => {
  if (v === "" || v === null || v === undefined) return undefined;
  return v;
}, z.coerce.date().optional());

const discountPercentage = z.preprocess(
  (v) => (v === "" || v == null ? undefined : Number(v)),
  z.number().int().min(1, "1–100%").max(100, "1–100%"),
);

const couponBaseObject = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .min(3, "Mínimo 3 caracteres")
    .max(30, "Máximo 30 caracteres")
    .regex(/^[A-Z0-9_-]+$/, "Use só letras, números, _ ou -"),
  description: optStr(255),
  discountPercentage,
  minSpend: optNonNegNumber,
  usageLimit: optPositiveInt,
  validFrom: optDate,
  validUntil: optDate,
  active: z.preprocess(
    (v) => (v === "" || v == null ? undefined : v),
    z.boolean().optional(),
  ),
});

function refineValidity<T extends { validFrom?: Date; validUntil?: Date }>(
  data: T,
) {
  return (
    !data.validFrom || !data.validUntil || data.validUntil >= data.validFrom
  );
}

export const createCouponSchema = couponBaseObject.refine(refineValidity, {
  message: "Validade final não pode ser antes da inicial",
  path: ["validUntil"],
});

export const updateCouponSchema = couponBaseObject
  .partial()
  .refine(refineValidity, {
    message: "Validade final não pode ser antes da inicial",
    path: ["validUntil"],
  });

export type CouponCreateInput = z.infer<typeof createCouponSchema>;
export type CouponUpdateInput = z.infer<typeof updateCouponSchema>;
