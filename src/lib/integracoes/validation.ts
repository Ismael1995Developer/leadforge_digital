/**
 * Schemas Zod do módulo de Integrações do cliente.
 */

import { z } from "zod";

const emptyToUndef = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

const optStr = (max = 255) =>
  z.preprocess(emptyToUndef, z.string().trim().max(max).optional());

/** Website id do Umami: sempre UUID. Colar a URL da página ou o link de
 *  compartilhamento passava na validação e virava um 401 do Umami ("sem
 *  acesso ao website") que não dizia o que estava errado. */
const UMAMI_WEBSITE_ID_MESSAGE =
  "ID do site no Umami inválido: use o website id (formato 2c05b0fa-99a4-45b5-8c51-2d4b8e0444b9), não a URL nem o link de compartilhamento.";

/** Upsert de UMA integração (plataforma) do cliente. */
export const integrationUpsertSchema = z
  .object({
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
  })
  .superRefine((value, ctx) => {
    if (
      value.platform === "UMAMI" &&
      value.externalId &&
      !z.guid().safeParse(value.externalId).success
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["externalId"],
        message: UMAMI_WEBSITE_ID_MESSAGE,
      });
    }
  });

export type IntegrationUpsertInput = z.infer<typeof integrationUpsertSchema>;

export const integrationConnectionTestSchema = z
  .object({
    platform: z.literal("UMAMI"),
  })
  .strict();

/** Vínculo Bolten: só o project_id escolhido na lista — o servidor confere
 *  na API da Bolten antes de gravar. */
export const boltenLinkSchema = z
  .object({
    projectId: z.string().trim().min(1).max(64),
  })
  .strict();
