/**
 * Artigos de ajuda (Feature-021.2). Texto puro: nada vira HTML. Marcas de tag
 * são removidas na entrada e a tela renderiza como texto.
 */

import { z } from "zod";

const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/;

/** Remove marcas de tag e normaliza quebras de linha. */
export function cleanText(value: string): string {
  return value
    .replace(/<[^>]*>/g, "")
    .replace(/[<>]/g, "")
    .replace(/\r\n?/g, "\n")
    .trim();
}

const text = (max: number) =>
  z
    .string()
    .transform(cleanText)
    .pipe(z.string().min(1).max(max))
    .refine((v) => !CONTROL.test(v), { message: "texto inválido" });

export const articleShape = {
  title: text(120),
  category: text(40),
  body: text(8000),
  published: z.boolean(),
  sortOrder: z.number().int().min(-1000).max(1000),
};

export const articleCreateSchema = z
  .object({
    ...articleShape,
    published: articleShape.published.default(false),
    sortOrder: articleShape.sortOrder.default(0),
  })
  .strict();

export const articleUpdateSchema = z
  .object(articleShape)
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: "nada a alterar" });

export const articleIdSchema = z.string().min(5).max(40);

export const helpSearchSchema = z.object({
  q: z.string().trim().max(80).optional(),
  category: z.string().trim().max(40).optional(),
});

export type ArticleCreate = z.infer<typeof articleCreateSchema>;
export type ArticleUpdate = z.infer<typeof articleUpdateSchema>;
