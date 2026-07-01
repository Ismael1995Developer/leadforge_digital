import { z } from "zod";

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

/** Criação de atalho. `space` vem do contexto (espaço ativo). */
export const createQuickReplySchema = z.object({
  space: z.string().trim().min(2).max(40),
  title: z.string().trim().min(1, "Informe um título").max(80),
  shortcut: z.preprocess(emptyToUndef, z.string().trim().max(40).optional()),
  text: z.string().trim().min(1, "Informe a mensagem").max(4000),
});
export type CreateQuickReplyInput = z.infer<typeof createQuickReplySchema>;

/** Edição parcial. `shortcut: ""` limpa o atalho (vira null). */
export const updateQuickReplySchema = z.object({
  title: z.string().trim().min(1).max(80).optional(),
  shortcut: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? null : v),
    z.string().trim().max(40).nullable().optional(),
  ),
  text: z.string().trim().min(1).max(4000).optional(),
});
export type UpdateQuickReplyInput = z.infer<typeof updateQuickReplySchema>;
