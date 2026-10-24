/**
 * Schemas de validação (Zod) dos Modelos de Checklist.
 */

import { z } from "zod";
import { SPACE_IDS } from "@backend/lib/spaces/config";

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

const spaceEnum = z.enum(SPACE_IDS as unknown as [string, ...string[]]);

const templateItemSchema = z.object({
  text: z.string().trim().min(1, "Informe o texto do item").max(280),
});

export const checklistTemplateSchema = z.object({
  name: z.string().trim().min(2, "Informe um nome").max(120),
  description: z.preprocess(
    emptyToUndef,
    z.string().trim().max(400).optional(),
  ),
  category: z.preprocess(emptyToUndef, z.string().trim().max(80).optional()),
  /** null/undefined = disponível em todos os espaços. */
  space: z.preprocess(emptyToUndef, spaceEnum.optional().nullable()),
  items: z
    .array(templateItemSchema)
    .min(1, "Adicione ao menos um item")
    .max(100),
  builtinSlug: z.preprocess(emptyToUndef, z.string().trim().max(80).optional()),
});

/** Atualização parcial (nome, itens etc. — inclui alternar `active`). */
export const updateChecklistTemplateSchema = checklistTemplateSchema
  .partial()
  .extend({ active: z.boolean().optional() });

export type ChecklistTemplateInput = z.infer<typeof checklistTemplateSchema>;
export type ChecklistTemplateUpdateInput = z.infer<
  typeof updateChecklistTemplateSchema
>;
