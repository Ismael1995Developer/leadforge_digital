import { z } from "zod";
import { isHttpUrl } from "@/utils/url";

export const updateProvaSocialStatsSchema = z.object({
  negociosAtendidos: z.string().trim().max(40).default(""),
  leadsProcessados: z.string().trim().max(40).default(""),
  tempoRespostaMedio: z.string().trim().max(40).default(""),
  videoDemoUrl: z
    .string()
    .trim()
    .max(500)
    .default("")
    .refine((v) => !v || isHttpUrl(v), {
      message: "URL inválida — use http:// ou https://",
    }),
  videoDemoTitle: z.string().trim().max(120).default(""),
  notifyEmailOnContact: z.boolean().default(true),
});

export type UpdateProvaSocialStatsInput = z.infer<
  typeof updateProvaSocialStatsSchema
>;
