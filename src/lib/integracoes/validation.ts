/**
 * Schemas Zod do módulo de Integrações do cliente.
 */

import { z } from "zod";

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

const optStr = (max = 255) =>
  z.preprocess(emptyToUndef, z.string().trim().max(max).optional());

/** Upsert de UMA integração (plataforma) do cliente. */
export const integrationUpsertSchema = z.object({
  platform: z.enum([
    "META_ADS",
    "FACEBOOK_PAGE",
    "INSTAGRAM",
    "GOOGLE_BUSINESS",
    "GOOGLE_ADS",
    "UMAMI",
  ]),
  externalId: optStr(255),
  externalName: optStr(255),
  // O usuário liga/desliga; PENDING/ERROR são estados que o sistema também usa.
  status: z
    .preprocess(
      emptyToUndef,
      z.enum(["PENDING", "CONNECTED", "ERROR", "DISABLED"]).optional(),
    )
    .optional(),
  // Parâmetros extras livres (business id, pixel id, moeda, fuso...).
  config: z.record(z.string(), z.unknown()).optional(),
});

export type IntegrationUpsertInput = z.infer<typeof integrationUpsertSchema>;

export const integrationConnectionTestSchema = z
  .object({
    platform: z.literal("UMAMI"),
  })
  .strict();
