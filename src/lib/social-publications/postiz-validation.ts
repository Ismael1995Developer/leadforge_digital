import { z } from "zod";

export const postizClientMappingSchema = z
  .object({
    groupId: z.string().trim().min(1).max(255),
    enabled: z.boolean(),
  })
  .strict();

/**
 * Escolha explícita de qual conta do grupo Postiz atende um canal. O
 * `externalIntegrationId` aqui é só um candidato: o backend só o aceita depois
 * de reencontrá-lo na resposta de `/integrations?group=...` do próprio grupo
 * do cliente (ver `selectPostizChannelForClient`).
 */
export const postizChannelSelectionSchema = z
  .object({
    channel: z.enum(["FACEBOOK", "INSTAGRAM"]),
    externalIntegrationId: z.string().trim().min(1).max(255),
  })
  .strict();
