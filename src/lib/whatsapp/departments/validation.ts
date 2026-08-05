import { z } from "zod";
import { DEPARTMENT_COLORS, DEPARTMENT_ICONS } from "./constants";

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

/** Criação de departamento. `space` vem do contexto (espaço ativo). */
export const createDepartmentSchema = z.object({
  space: z.string().trim().min(2).max(40),
  name: z.string().trim().min(1, "Informe um nome").max(60),
  description: z.preprocess(
    emptyToUndef,
    z.string().trim().max(280).optional(),
  ),
  color: z.enum(DEPARTMENT_COLORS).optional(),
  icon: z.enum(DEPARTMENT_ICONS).optional(),
  order: z.number().int().min(0).max(9999).optional(),
  isDefault: z.boolean().optional(),
});
export type CreateDepartmentInput = z.infer<typeof createDepartmentSchema>;

/** Edição parcial. `slug` nunca é editável — é o vínculo com as conversas já existentes. */
export const updateDepartmentSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  description: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? null : v),
    z.string().trim().max(280).nullable().optional(),
  ),
  color: z.enum(DEPARTMENT_COLORS).nullable().optional(),
  icon: z.enum(DEPARTMENT_ICONS).nullable().optional(),
  order: z.number().int().min(0).max(9999).optional(),
  isDefault: z.boolean().optional(),
  active: z.boolean().optional(),
});
export type UpdateDepartmentInput = z.infer<typeof updateDepartmentSchema>;
