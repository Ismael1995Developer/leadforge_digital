import { z } from "zod";

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

const hexColor = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, "Cor inválida (use #rrggbb)");

const KIND_VALUES = ["TAG", "OBJECTION", "LOSS_REASON"] as const;

export const createCatalogItemSchema = z.object({
  kind: z.enum(KIND_VALUES),
  name: z.string().trim().min(1, "Informe um nome").max(80),
  color: z.preprocess(emptyToUndef, hexColor.optional()),
  description: z.preprocess(
    emptyToUndef,
    z.string().trim().max(280).optional(),
  ),
  order: z.number().int().min(0).max(9999).optional(),
});
export type CreateCatalogItemInput = z.infer<typeof createCatalogItemSchema>;

export const updateCatalogItemSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  color: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? null : v),
    hexColor.nullable().optional(),
  ),
  description: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? null : v),
    z.string().trim().max(280).nullable().optional(),
  ),
  order: z.number().int().min(0).max(9999).optional(),
  active: z.boolean().optional(),
});
export type UpdateCatalogItemInput = z.infer<typeof updateCatalogItemSchema>;
