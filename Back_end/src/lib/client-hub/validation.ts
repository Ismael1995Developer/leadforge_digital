import { z } from "zod";

/** O browser não escolhe prazo, versão, organização nem cliente na decisão. */
export const createInviteSchema = z
  .object({
    organizationId: z.string().trim().min(1).max(64),
    clientId: z.string().trim().min(1).max(64),
  })
  .strict();

export const acceptInviteSchema = z
  .object({
    token: z.string().trim().min(20).max(200),
  })
  .strict();

export const revokeInviteSchema = z
  .object({
    inviteId: z.string().trim().min(1).max(64),
  })
  .strict();

export const decisionSchema = z
  .object({
    projectId: z.string().trim().min(1).max(64),
    decision: z.enum(["APPROVE", "REQUEST_CHANGES"]),
    comment: z.string().trim().max(2_000).optional(),
  })
  .strict();

export type DecisionBody = z.infer<typeof decisionSchema>;
