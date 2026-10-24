import { z } from "zod";

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

const hexColor = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, "Cor inválida (use #rrggbb)");

const STAGE_CATEGORY_VALUES = [
  "NEW_LEAD",
  "CONTACTED",
  "DIAGNOSIS",
  "PROPOSAL_SENT",
  "NEGOTIATION",
  "WON",
  "LOST",
] as const;

export const createPipelineSchema = z.object({
  name: z.string().trim().min(2, "Informe um nome").max(80),
  isDefault: z.boolean().optional(),
  order: z.number().int().min(0).max(9999).optional(),
});
export type CreatePipelineInput = z.infer<typeof createPipelineSchema>;

export const updatePipelineSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  isDefault: z.boolean().optional(),
  order: z.number().int().min(0).max(9999).optional(),
  active: z.boolean().optional(),
});
export type UpdatePipelineInput = z.infer<typeof updatePipelineSchema>;

export const createStageSchema = z.object({
  name: z.string().trim().min(2, "Informe um nome").max(60),
  color: z.preprocess(emptyToUndef, hexColor.optional()),
  category: z.enum(STAGE_CATEGORY_VALUES),
  order: z.number().int().min(0).max(9999).optional(),
  isInitial: z.boolean().optional(),
  defaultProbability: z.number().int().min(0).max(100).optional().nullable(),
  maxDays: z.number().int().min(0).max(3650).optional().nullable(),
});
export type CreateStageInput = z.infer<typeof createStageSchema>;

export const updateStageSchema = z.object({
  name: z.string().trim().min(2).max(60).optional(),
  color: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? null : v),
    hexColor.nullable().optional(),
  ),
  category: z.enum(STAGE_CATEGORY_VALUES).optional(),
  order: z.number().int().min(0).max(9999).optional(),
  isInitial: z.boolean().optional(),
  active: z.boolean().optional(),
  defaultProbability: z.number().int().min(0).max(100).optional().nullable(),
  maxDays: z.number().int().min(0).max(3650).optional().nullable(),
});
export type UpdateStageInput = z.infer<typeof updateStageSchema>;

/** Reordenar etapas: lista completa de ids na nova ordem (drag-and-drop na tela de config). */
export const reorderStagesSchema = z.object({
  stageIds: z.array(z.string().min(1)).min(1).max(100),
});
export type ReorderStagesInput = z.infer<typeof reorderStagesSchema>;
