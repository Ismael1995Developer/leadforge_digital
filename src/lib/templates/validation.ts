/**
 * Schemas Zod do módulo Central de Templates.
 */

import { z } from "zod";

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

const optStr = (max = 255) =>
  z.preprocess(emptyToUndef, z.string().trim().max(max).optional());

const templateObject = z.object({
  category: z.string().trim().min(1, "Informe a categoria").max(80),
  title: z.string().trim().min(2, "Informe um título").max(180),
  body: z.string().trim().min(1, "Escreva a mensagem").max(5000),
  channel: optStr(40),
  favorite: z.boolean().optional(),
  active: z.boolean().optional(),
});

export const createTemplateSchema = templateObject;
export const updateTemplateSchema = templateObject.partial();

export type TemplateCreateInput = z.infer<typeof createTemplateSchema>;
export type TemplateUpdateInput = z.infer<typeof updateTemplateSchema>;
