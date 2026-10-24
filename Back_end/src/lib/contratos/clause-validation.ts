import { z } from "zod";

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

export const createClauseSchema = z.object({
  title: z.string().trim().min(1, "Informe o título da cláusula").max(160),
  content: z.string().min(1, "O conteúdo não pode estar vazio").max(20000),
  serviceIds: z.array(z.string()).optional().default([]),
});

export const updateClauseSchema = z.object({
  title: z.preprocess(
    emptyToUndef,
    z.string().trim().min(1).max(160).optional(),
  ),
  content: z.preprocess(emptyToUndef, z.string().min(1).max(20000).optional()),
  serviceIds: z.array(z.string()).optional(),
});

export type ClauseCreateInput = z.infer<typeof createClauseSchema>;
export type ClauseUpdateInput = z.infer<typeof updateClauseSchema>;
