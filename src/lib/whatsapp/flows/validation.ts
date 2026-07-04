import { z } from "zod";

const stepSchema = z.object({
  text: z.string().trim().min(1, "Informe o texto do passo").max(4000),
  // Até 7 dias de espera.
  waitMinutes: z.number().int().min(0).max(10080).default(0),
});

/** Criação de fluxo. `space` vem do contexto (espaço ativo). */
export const createFlowSchema = z.object({
  space: z.string().trim().min(2).max(40),
  name: z.string().trim().min(1, "Informe um nome").max(120),
  active: z.boolean().default(false),
  steps: z.array(stepSchema).min(1, "Adicione ao menos um passo").max(50),
});
export type CreateFlowInput = z.infer<typeof createFlowSchema>;

/** Edição parcial — `steps`, quando enviado, substitui a lista inteira. */
export const updateFlowSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  active: z.boolean().optional(),
  steps: z.array(stepSchema).min(1).max(50).optional(),
});
export type UpdateFlowInput = z.infer<typeof updateFlowSchema>;
