/**
 * Schemas Zod do módulo Vínculos.
 */

import { z } from "zod";
import { SPACE_IDS } from "@backend/lib/spaces/config";

const spaceEnum = z.enum(SPACE_IDS as unknown as [string, ...string[]]);

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

const optStr = (max = 120) =>
  z.preprocess(emptyToUndef, z.string().trim().max(max).optional());

const optNum = z.preprocess((v) => {
  if (v === "" || v === null || v === undefined) return undefined;
  const n =
    typeof v === "number"
      ? v
      : Number(String(v).replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? n : undefined;
}, z.number().nonnegative("Valor inválido").optional());

export const userSpaceRoleSchema = z.object({
  space: spaceEnum,
  tipo: z.enum(["SOCIO", "CLT", "TERCEIRO"]),
  cargo: optStr(120),
  departamentos: z.array(z.string().trim().max(60)).max(10).default([]),
  salary: optNum,
  profitSharePercent: z.preprocess(
    (v) => (v === "" || v === null || v === undefined ? undefined : v),
    z.number().min(0).max(100).optional(),
  ),
  dueDay: z.preprocess(
    (v) => (v === "" || v === null || v === undefined ? undefined : Number(v)),
    z.number().int().min(1).max(31).optional(),
  ),
});

export const userSpaceRolesSchema = z
  .array(userSpaceRoleSchema)
  .max(4)
  .refine((rows) => new Set(rows.map((r) => r.space)).size === rows.length, {
    message: "Cada espaço pode ter só um vínculo",
  });

export type UserSpaceRoleInput = z.infer<typeof userSpaceRoleSchema>;
export type UserSpaceRolesInput = z.infer<typeof userSpaceRolesSchema>;
