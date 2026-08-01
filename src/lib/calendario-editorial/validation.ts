import { z } from "zod";

const base = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida"),
  type: z.enum(["POST", "REUNIAO"]).default("POST"),
  network: z.string().trim().max(40).optional(),
  description: z.string().trim().max(2000).optional(),
  funnel: z.enum(["TOFU", "MOFU", "BOFU"]).optional(),
  postType: z.string().trim().max(60).optional(),
  status: z.enum(["RASCUNHO", "APROVADO", "PUBLICADO"]).default("RASCUNHO"),
  // Publicação social multi-canal (n8n) — independente do `network` legado
  // acima. Um post pode marcar Facebook e/ou Instagram simultaneamente.
  channels: z
    .array(z.enum(["FACEBOOK", "INSTAGRAM"]))
    .max(2)
    .default([]),
  // Instante exato (não só o dia) em que os jobs de canal ficam elegíveis
  // pro claim-due — só relevante quando `channels` não está vazio.
  scheduledAt: z.string().datetime().optional(),
});

/** Criação: rede social obrigatória quando for um post (reunião não precisa). */
export const contentPostCreateSchema = base.refine(
  (data) => data.type === "REUNIAO" || !!data.network,
  { message: "Selecione a rede social.", path: ["network"] },
);

export const contentPostUpdateSchema = base.partial();

export type ContentPostCreateInput = z.infer<typeof contentPostCreateSchema>;
export type ContentPostUpdateInput = z.infer<typeof contentPostUpdateSchema>;
