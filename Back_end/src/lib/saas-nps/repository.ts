/**
 * Pesquisa de satisfação do cliente SaaS (Feature-021.3).
 *
 * A organização vem do TENANT da sessão, nunca do corpo. Uma resposta por
 * pessoa e trimestre (índice único): repetir o envio não duplica nem altera a
 * nota (idempotente, devolve o que já foi gravado).
 */

import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { cleanText } from "@backend/lib/saas-help/validation";
import { NPS_MIN_ACCOUNT_DAYS, quarterOf } from "./quarter";

type Db = PrismaClient | Prisma.TransactionClient;

export const npsBodySchema = z
  .object({
    score: z.number().int().min(0).max(10),
    comment: z
      .string()
      .transform(cleanText)
      .pipe(z.string().max(500))
      .optional(),
  })
  .strict();

export interface NpsStatusDTO {
  /** Mostrar a pesquisa agora? O servidor decide. */
  due: boolean;
  quarter: string;
}

export async function npsStatus(
  db: Db,
  input: { tenantId: string; userId: string; now?: Date },
): Promise<NpsStatusDTO> {
  const now = input.now ?? new Date();
  const quarter = quarterOf(now);
  const [membership, answered] = await Promise.all([
    db.tenantMembership.findFirst({
      where: { tenantId: input.tenantId, userId: input.userId, active: true },
      select: { createdAt: true },
    }),
    db.saasNpsResponse.findUnique({
      where: { userId_quarter: { userId: input.userId, quarter } },
      select: { id: true },
    }),
  ]);
  if (!membership || answered) return { due: false, quarter };
  const ageDays = (now.getTime() - membership.createdAt.getTime()) / 86_400_000;
  return { due: ageDays >= NPS_MIN_ACCOUNT_DAYS, quarter };
}

export async function submitNps(
  db: Db,
  input: {
    organizationId: string;
    userId: string;
    score: number;
    comment?: string;
    now?: Date;
  },
): Promise<{ created: boolean }> {
  const quarter = quarterOf(input.now ?? new Date());
  try {
    await db.saasNpsResponse.create({
      data: {
        organizationId: input.organizationId,
        userId: input.userId,
        quarter,
        score: input.score,
        comment: input.comment ? input.comment : null,
      },
    });
    return { created: true };
  } catch (e) {
    if (
      e instanceof Prisma.PrismaClientKnownRequestError &&
      e.code === "P2002"
    ) {
      return { created: false };
    }
    throw e;
  }
}
