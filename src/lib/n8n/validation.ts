import { z } from "zod";

export const n8nConnectionSchema = z.object({
  baseUrl: z
    .string()
    .trim()
    .url("Informe uma URL válida.")
    .max(500)
    .refine((value) => {
      const protocol = new URL(value).protocol;
      return protocol === "http:" || protocol === "https:";
    }, "A URL deve começar com http:// ou https://."),
  apiKey: z.string().trim().min(1, "Informe a API key do n8n.").max(1000),
});

export const n8nConnectionTestSchema = z.object({
  baseUrl: n8nConnectionSchema.shape.baseUrl.optional(),
  apiKey: z.string().trim().min(1).max(1000).optional(),
});
