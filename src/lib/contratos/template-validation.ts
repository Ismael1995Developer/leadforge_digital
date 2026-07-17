import { z } from "zod";

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

export const createTemplateSchema = z.object({
  name: z.string().trim().min(1, "Informe o nome do modelo").max(120),
  content: z.string().min(1, "O conteúdo não pode estar vazio").max(50000),
  isDefault: z.preprocess(
    (v) => (v === "" || v == null ? undefined : v),
    z.boolean().optional().default(false),
  ),
});

export const updateTemplateSchema = z.object({
  name: z.preprocess(
    emptyToUndef,
    z.string().trim().min(1).max(120).optional(),
  ),
  content: z.preprocess(emptyToUndef, z.string().min(1).max(50000).optional()),
  isDefault: z.preprocess(
    (v) => (v === "" || v == null ? undefined : v),
    z.boolean().optional(),
  ),
});

export type TemplateCreateInput = z.infer<typeof createTemplateSchema>;
export type TemplateUpdateInput = z.infer<typeof updateTemplateSchema>;
