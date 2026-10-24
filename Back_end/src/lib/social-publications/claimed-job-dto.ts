/**
 * Monta o payload que o n8n recebe ao reivindicar um job (claim-due/claim-one)
 * — tudo que ele precisa pra executar sem lookups extra. Fica fora de
 * repository.ts porque compõe leitura de banco COM assinatura de mídia
 * (precisa de env: SOCIAL_MEDIA_URL_SECRET/NEXT_PUBLIC_BASE_URL), diferente
 * do resto do repositório que fica agnóstico de ambiente.
 */

import type { SocialPublicationJob } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { getIntegrationForJob } from "./repository";
import { signMediaAccess } from "./media-token";

export interface ClaimedJobDTO {
  jobId: string;
  publicationId: string;
  channel: string;
  tenantId: string;
  idempotencyKey: string;
  attempts: number;
  maxAttempts: number;
  content: {
    caption: string | null;
    media: { url: string; mimeType: string }[];
  };
  integration: {
    externalId: string | null;
    externalName: string | null;
  } | null;
}

export async function buildClaimedJobDTO(
  job: SocialPublicationJob,
): Promise<ClaimedJobDTO> {
  const [post, integration] = await Promise.all([
    prisma.contentPost.findUniqueOrThrow({
      where: { id: job.postId },
      include: { media: { orderBy: { position: "asc" } } },
    }),
    getIntegrationForJob(job),
  ]);

  const secret = process.env.SOCIAL_MEDIA_URL_SECRET;
  const baseUrl = process.env.NEXT_PUBLIC_BASE_URL ?? "";
  // Sem o segredo configurado, não há como assinar URL pública — a lista vem
  // vazia (o n8n não recebe mídia inacessível) em vez de vazar uma URL
  // autenticada que ele nunca conseguiria buscar.
  const media =
    secret && baseUrl
      ? post.media.map((m) => ({
          url: signMediaAccess({
            jobId: job.id,
            mediaId: m.id,
            secret,
            baseUrl,
          }).url,
          mimeType: m.mimeType,
        }))
      : [];

  return {
    jobId: job.id,
    publicationId: job.postId,
    channel: job.channel,
    tenantId: job.tenantId,
    idempotencyKey: job.idempotencyKey,
    attempts: job.attempts,
    maxAttempts: job.maxAttempts,
    content: {
      caption: post.description,
      media,
    },
    integration: integration
      ? {
          externalId: integration.externalId,
          externalName: integration.externalName,
        }
      : null,
  };
}
