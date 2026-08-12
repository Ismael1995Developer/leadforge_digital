import { z } from "zod";

export const updateProvaSocialStatsSchema = z.object({
  negociosAtendidos: z.string().trim().max(40).default(""),
  leadsProcessados: z.string().trim().max(40).default(""),
  tempoRespostaMedio: z.string().trim().max(40).default(""),
});

export type UpdateProvaSocialStatsInput = z.infer<
  typeof updateProvaSocialStatsSchema
>;
