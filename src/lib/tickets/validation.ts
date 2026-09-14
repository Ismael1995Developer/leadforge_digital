/**
 * Schemas Zod do módulo de Tickets.
 * - publicTicketSchema: abertura pública (exige consentimento LGPD).
 * - updateTicketSchema: triagem no painel (status/prioridade/notas).
 */

import { z } from "zod";

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

const optStr = (max = 255) =>
  z.preprocess(emptyToUndef, z.string().trim().max(max).optional());

const priorityEnum = z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]);
const statusEnum = z.enum([
  "OPEN",
  "IN_PROGRESS",
  "WAITING",
  "RESOLVED",
  "CLOSED",
  "CANCELLED",
]);

/**
 * Abertura pública. `space` vem do slug da URL. `consent` precisa ser true
 * (LGPD). `desiredDate` aceita "YYYY-MM-DD" (input date). `website`/`fax` são
 * honeypots — se preenchidos, a rota descarta silenciosamente.
 */
export const publicTicketSchema = z.object({
  space: z.string().trim().min(2).max(40),
  type: z.string().trim().min(1, "Selecione o tipo do chamado").max(60),
  category: optStr(60),
  subject: optStr(140),
  description: optStr(4000),

  requesterName: z.string().trim().min(2, "Informe seu nome").max(120),
  requesterEmail: z.string().trim().email("E-mail inválido").max(180),
  requesterPhone: optStr(40),

  priority: priorityEnum.default("MEDIUM"),
  desiredDate: z.preprocess(
    emptyToUndef,
    z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida")
      .optional(),
  ),

  cep: optStr(12),
  address: optStr(200),
  addressNumber: optStr(20),
  complement: optStr(120),
  neighborhood: optStr(120),
  city: optStr(120),
  state: optStr(2),

  consent: z.boolean(),

  // anti-bot (Cloudflare Turnstile) — opcional aqui de propósito: quem exige
  // é o servidor, e só quando TURNSTILE_SECRET_KEY existe (ver lib/turnstile).
  // Tornar obrigatório no schema quebraria o ambiente local/test, onde o
  // Turnstile fica desligado — mesmo padrão de bio-instagram/validation.ts.
  turnstileToken: z.string().optional(),

  // honeypots — bots costumam preencher; devem ficar vazios.
  website: z.string().max(0).optional().or(z.literal("")),
  fax: z.string().max(0).optional().or(z.literal("")),
});

export type PublicTicketInput = z.infer<typeof publicTicketSchema>;

/** Triagem: tudo opcional (atualização parcial). */
export const updateTicketSchema = z.object({
  status: statusEnum.optional(),
  priority: priorityEnum.optional(),
  internalNotes: optStr(4000),
  subject: optStr(140),
});

export type UpdateTicketInput = z.infer<typeof updateTicketSchema>;
