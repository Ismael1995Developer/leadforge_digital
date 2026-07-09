import { z } from "zod";

export const bioNicheEnum = z.enum([
  "advocacia",
  "beleza",
  "fitness",
  "consultoria",
  "geral",
]);

export const generateBioSchema = z.object({
  visitorToken: z.string().trim().min(8).max(120),
  niche: bioNicheEnum,
  handle: z.string().trim().max(60).optional().or(z.literal("")),
  activity: z.string().trim().min(3, "Conte o que você faz").max(200),
  audience: z.string().trim().max(200).optional().or(z.literal("")),
  goal: z.enum(["vender_mais", "seguidores", "autoridade", "contatos"]),
  style: z.enum(["profissional", "criativa", "direta", "elegante"]),
  // anti-bot (Cloudflare Turnstile) — opcional, só validado se configurado no servidor.
  turnstileToken: z.string().optional(),
  // honeypot — bots costumam preencher; se vier, o generate é descartado silenciosamente.
  website: z.string().max(0).optional().or(z.literal("")),
});

export type GenerateBioSchema = z.infer<typeof generateBioSchema>;

export const desbloquearSchema = z.object({
  visitorToken: z.string().trim().min(8).max(120),
  paymentId: z.string().trim().min(1).max(120),
  handle: z.string().trim().max(60).optional().or(z.literal("")),
  activity: z.string().trim().min(3, "Conte o que você faz").max(200),
  audience: z.string().trim().max(200).optional().or(z.literal("")),
  goal: z.enum(["vender_mais", "seguidores", "autoridade", "contatos"]),
  style: z.enum(["profissional", "criativa", "direta", "elegante"]),
  contactName: z.string().trim().max(120).optional().or(z.literal("")),
  contactEmail: z
    .string()
    .trim()
    .email("E-mail inválido")
    .max(160)
    .optional()
    .or(z.literal("")),
  contactWhatsapp: z.string().trim().max(40).optional().or(z.literal("")),
  consent: z.boolean().optional().default(false),
});

export type DesbloquearSchema = z.infer<typeof desbloquearSchema>;
