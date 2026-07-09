import { z } from "zod";

const base = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida"),
  type: z.enum(["POST", "REUNIAO"]).default("POST"),
  network: z.string().trim().max(40).optional(),
  description: z.string().trim().max(2000).optional(),
  funnel: z.enum(["TOFU", "MOFU", "BOFU"]).optional(),
  postType: z.string().trim().max(60).optional(),
  status: z.enum(["RASCUNHO", "APROVADO", "PUBLICADO"]).default("RASCUNHO"),
});

/** Criação: rede social obrigatória quando for um post (reunião não precisa). */
export const contentPostCreateSchema = base.refine(
  (data) => data.type === "REUNIAO" || !!data.network,
  { message: "Selecione a rede social.", path: ["network"] },
);

export const contentPostUpdateSchema = base.partial();

export type ContentPostCreateInput = z.infer<typeof contentPostCreateSchema>;
export type ContentPostUpdateInput = z.infer<typeof contentPostUpdateSchema>;
