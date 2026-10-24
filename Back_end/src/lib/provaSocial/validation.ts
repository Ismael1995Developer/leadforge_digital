import { z } from "zod";
import { isHttpUrl } from "@backend/lib/shared/url";

/** URL de vídeo opcional (embed YouTube/Vimeo ou MP4 direto) — vazio é
 *  sempre válido (cai no fallback local de cada seção). */
const videoUrlField = () =>
  z
    .string()
    .trim()
    .max(500)
    .default("")
    .refine((v) => !v || isHttpUrl(v), {
      message: "URL inválida — use http:// ou https://",
    });

export const updateProvaSocialStatsSchema = z.object({
  negociosAtendidos: z.string().trim().max(40).default(""),
  leadsProcessados: z.string().trim().max(40).default(""),
  tempoRespostaMedio: z.string().trim().max(40).default(""),
  videoDemoUrl: videoUrlField(),
  videoDemoTitle: z.string().trim().max(120).default(""),
  videoFunilUrl: videoUrlField(),
  videoTarefasUrl: videoUrlField(),
  notifyEmailOnContact: z.boolean().default(true),
});

export type UpdateProvaSocialStatsInput = z.infer<
  typeof updateProvaSocialStatsSchema
>;
