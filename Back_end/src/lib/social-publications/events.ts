/**
 * Registro de evento por job (SocialPublicationJobEvent) — módulo
 * compartilhado entre repository.ts (callbacks published/failed) e
 * dispatch.ts (tentativas de disparo), pra evitar import circular entre os
 * dois (dispatch.ts é importado por repository.ts em requestPublishNow/retryJob).
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { sanitizeMetaResponse } from "./sanitize-meta-response";

export type SocialPublicationEventType =
  | "DISPATCH_ATTEMPT"
  | "CLAIMED"
  | "PUBLISHED"
  | "FAILED";

export async function recordJobEvent(input: {
  jobId: string;
  type: SocialPublicationEventType;
  automationId?: string | null;
  httpStatus?: number | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  externalId?: string | null;
  requestedById?: string | null;
  metadata?: unknown;
}): Promise<void> {
  await prisma.socialPublicationJobEvent.create({
    data: {
      jobId: input.jobId,
      type: input.type,
      automationId: input.automationId ?? null,
      httpStatus: input.httpStatus ?? null,
      errorCode: input.errorCode ?? null,
      errorMessage: input.errorMessage ?? null,
      externalId: input.externalId ?? null,
      requestedById: input.requestedById ?? null,
      metadata: (sanitizeMetaResponse(input.metadata ?? null) ??
        Prisma.JsonNull) as Prisma.InputJsonValue,
    },
  });
}
