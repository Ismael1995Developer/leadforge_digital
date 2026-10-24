/**
 * Publicação de texto pelo Postiz (fase 1: somente Facebook). Caminho
 * paralelo ao executor legado, nunca simultâneo: `publish-now` escolhe um dos
 * dois pelo `resolveSocialPublishingProvider`, e a fila do n8n exclui por SQL
 * os clientes com opt-in POSTIZ (ver `NOT_POSTIZ_CLIENT` em repository.ts).
 *
 * Idempotência (P0). A API pública do Postiz não oferece chave de
 * idempotência nem consulta de post por referência própria, então não existe
 * reconciliação automática possível. O desenho compensa isso com três
 * barreiras:
 *
 * 1. `externalId` já preenchido = já publicado: recusa antes de qualquer
 *    chamada HTTP. Sobrevive ao "Tentar novamente" porque `retryJob` não
 *    limpa `externalId`.
 * 2. Claim atômico (`updateMany` com `status: AGENDADO` no WHERE) antes do
 *    envio: duplo clique/corrida perde a disputa e não envia.
 * 3. Resultado INCERTO (timeout, erro de rede, 5xx na escrita) grava
 *    `POSTIZ_OUTCOME_UNKNOWN` e trava novo envio até conferência humana —
 *    repetir aqui é o único jeito de duplicar uma publicação de verdade.
 */

import type { SocialPublicationJob } from "@prisma/client";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from "@backend/lib/api";
import { prisma } from "@backend/lib/prisma";
import { recordJobEvent } from "./events";
import { syncContentPostAfterJobChange } from "./repository";
import { isPostizClientPaused, POSTIZ_PAUSED_MESSAGE } from "./postiz-pausa";
import { PostizProvider, PostizProviderError } from "./postiz-provider";
import {
  getPostizPublishTarget,
  resolveSocialPublishingProvider,
} from "./postiz-repository";
import type {
  CreateTextPostInput,
  CreateTextPostResult,
  SocialPublishingChannel,
  SocialPublishingProviderKind,
} from "./provider";

/** Marca de "não sabemos se publicou" — bloqueia reenvio automático. */
export const POSTIZ_OUTCOME_UNKNOWN_CODE = "POSTIZ_OUTCOME_UNKNOWN";

interface PostizTextPublisher {
  createTextPost(input: CreateTextPostInput): Promise<CreateTextPostResult>;
}

interface PostizChannelResolver {
  listChannels(groupId: string): Promise<SocialPublishingChannel[]>;
}

export interface PublishPostizTextInput {
  jobId: string;
  tenantId: string;
  space: string;
  /** `null` = disparo automático do scheduler (convenção do schema). */
  requestedById: string | null;
  publisher?: PostizTextPublisher;
  channelResolver?: PostizChannelResolver;
}

/**
 * Um 429 recebeu resposta do Postiz sem criar nada — repetir é seguro. Todo o
 * resto é problema de configuração (não resolve repetindo) ou resultado
 * incerto (repetir duplicaria).
 */
function isRetryable(error: PostizProviderError): boolean {
  return !error.outcomeUnknown && error.code === "RATE_LIMIT";
}

/**
 * Qual executor atende este job. Usada pelas rotas de ação do painel para
 * escolher UM caminho — as pré-condições do legado (mídia HTTPS, integração
 * Meta ativa) não se aplicam a texto no Postiz, então a ramificação acontece
 * antes delas.
 */
export async function resolveProviderForJob(input: {
  jobId: string;
  tenantId: string;
  space: string;
}): Promise<SocialPublishingProviderKind> {
  const job = await prisma.socialPublicationJob.findFirst({
    where: { id: input.jobId, tenantId: input.tenantId, space: input.space },
    select: { clientId: true },
  });
  if (!job) throw new NotFoundError("Job de publicação não encontrado.");
  return resolveSocialPublishingProvider({
    tenantId: input.tenantId,
    space: input.space,
    clientId: job.clientId,
  });
}

/**
 * "Tentar novamente" de um job POSTIZ em FALHA. Não pode passar pelo
 * `retryJob` legado por dois motivos: ele redispara pro n8n (dois executores
 * no mesmo job) e limpa `lastErrorCode`, o que apagaria justamente a marca
 * `POSTIZ_OUTCOME_UNKNOWN` que impede a republicação duplicada. Por isso as
 * barreiras são checadas ANTES de qualquer reset.
 */
export async function retryPostizTextNow(
  input: PublishPostizTextInput,
): Promise<SocialPublicationJob> {
  const job = await prisma.socialPublicationJob.findFirst({
    where: { id: input.jobId, tenantId: input.tenantId, space: input.space },
    select: {
      id: true,
      status: true,
      externalId: true,
      lastErrorCode: true,
      clientId: true,
    },
  });
  if (!job) throw new NotFoundError("Job de publicação não encontrado.");
  // Cliente pausado pelo ciclo de vida: nada é resetado nem reenviado.
  if (
    await isPostizClientPaused({
      tenantId: input.tenantId,
      space: input.space,
      clientId: job.clientId,
    })
  ) {
    throw new ConflictError(POSTIZ_PAUSED_MESSAGE);
  }

  if (job.externalId) {
    throw new ConflictError(
      "Este canal já tem publicação registrada no Postiz. Confira no Postiz antes de enviar de novo.",
    );
  }
  if (job.lastErrorCode === POSTIZ_OUTCOME_UNKNOWN_CODE) {
    throw new ConflictError(
      "A tentativa anterior não foi confirmada pelo Postiz. Verifique no Postiz se a publicação saiu antes de tentar de novo.",
    );
  }
  if (job.status !== "FALHA") {
    throw new ConflictError(
      `Só é possível reprocessar um job em FALHA (status atual: ${job.status}).`,
    );
  }

  await prisma.socialPublicationJob.update({
    where: { id: job.id },
    data: {
      status: "AGENDADO",
      attempts: 0,
      scheduledAt: new Date(),
      claimedAt: null,
      claimedBy: null,
      lastErrorCode: null,
      lastErrorMessage: null,
      lastHttpStatus: null,
      lastRetryable: null,
      requestedById: input.requestedById,
    },
  });

  return publishPostizTextNow(input);
}

export async function publishPostizTextNow(
  input: PublishPostizTextInput,
): Promise<SocialPublicationJob> {
  const job = await prisma.socialPublicationJob.findFirst({
    where: { id: input.jobId, tenantId: input.tenantId, space: input.space },
  });
  if (!job) throw new NotFoundError("Job de publicação não encontrado.");

  // Barreira 1 — já existe publicação no provider.
  if (job.externalId) {
    throw new ConflictError(
      "Este canal já tem publicação registrada no Postiz. Confira no Postiz antes de enviar de novo.",
    );
  }
  // Barreira 3 — tentativa anterior sem confirmação.
  if (job.lastErrorCode === POSTIZ_OUTCOME_UNKNOWN_CODE) {
    throw new ConflictError(
      "A tentativa anterior não foi confirmada pelo Postiz. Verifique no Postiz se a publicação saiu antes de tentar de novo.",
    );
  }
  if (job.channel !== "FACEBOOK") {
    throw new BadRequestError(
      "Nesta fase o Postiz publica somente texto no Facebook.",
    );
  }
  if (job.status !== "AGENDADO") {
    throw new ConflictError(
      `Job não está pronto para publicação agora (status atual: ${job.status}).`,
    );
  }

  const post = await prisma.contentPost.findUniqueOrThrow({
    where: { id: job.postId },
  });
  if (post.status !== "APROVADO") {
    throw new BadRequestError("O conteúdo precisa estar aprovado.");
  }
  const content = post.description?.trim() ?? "";
  if (!content) {
    throw new BadRequestError(
      "O conteúdo não tem texto para publicar no Facebook.",
    );
  }

  const scope = {
    tenantId: job.tenantId,
    space: job.space,
    clientId: job.clientId,
  };
  // Cliente suspenso/cancelado (5B.6.2): nem o botão nem o scheduler publicam.
  if (await isPostizClientPaused(scope)) {
    throw new ConflictError(POSTIZ_PAUSED_MESSAGE);
  }
  // Defesa em profundidade: a rota já ramificou, mas um job de cliente LEGACY
  // nunca pode sair por aqui (seria o caso "dois executores no mesmo job").
  if ((await resolveSocialPublishingProvider(scope)) !== "POSTIZ") {
    throw new ConflictError(
      "Este cliente publica pelo fluxo legado; o Postiz não deve enviar este job.",
    );
  }

  const provider = new PostizProvider();
  const target = await getPostizPublishTarget(
    scope,
    "FACEBOOK",
    input.channelResolver ?? provider,
  );

  // Barreira 2 — claim atômico: só um envio por job.
  const claimed = await prisma.socialPublicationJob.updateMany({
    where: { id: job.id, status: "AGENDADO" },
    data: {
      status: "PROCESSANDO",
      claimedAt: new Date(),
      claimedBy: "postiz",
      attempts: { increment: 1 },
      requestedById: input.requestedById,
    },
  });
  if (claimed.count === 0) {
    throw new ConflictError("Este job já está sendo publicado.");
  }
  await recordJobEvent({
    jobId: job.id,
    type: "CLAIMED",
    requestedById: input.requestedById,
    metadata: { provider: "POSTIZ", channel: target.displayName },
  });

  try {
    const result = await (input.publisher ?? provider).createTextPost({
      externalIntegrationId: target.externalIntegrationId,
      network: "FACEBOOK",
      content,
    });

    const published = await prisma.socialPublicationJob.update({
      where: { id: job.id },
      data: {
        status: "PUBLICADO",
        externalId: result.externalPostId,
        publishedAt: new Date(),
        lastErrorCode: null,
        lastErrorMessage: null,
        lastHttpStatus: null,
        lastRetryable: null,
      },
    });
    await recordJobEvent({
      jobId: job.id,
      type: "PUBLISHED",
      externalId: result.externalPostId,
      requestedById: input.requestedById,
      metadata: { provider: "POSTIZ" },
    });
    await syncContentPostAfterJobChange(job.postId);
    return published;
  } catch (error) {
    const providerError =
      error instanceof PostizProviderError
        ? error
        : new PostizProviderError(
            "PROVIDER",
            "Não foi possível publicar pelo Postiz.",
            undefined,
            // Erro desconhecido depois do claim: assume incerto, nunca
            // "com certeza não publicou".
            true,
          );

    const errorCode = providerError.outcomeUnknown
      ? POSTIZ_OUTCOME_UNKNOWN_CODE
      : `POSTIZ_${providerError.code}`;
    const errorMessage = providerError.outcomeUnknown
      ? "Sem confirmação do Postiz. Verifique no Postiz se a publicação saiu antes de tentar de novo."
      : providerError.message;

    await prisma.socialPublicationJob.update({
      where: { id: job.id },
      data: {
        status: "FALHA",
        lastErrorCode: errorCode,
        lastErrorMessage: errorMessage,
        lastHttpStatus: providerError.httpStatus ?? null,
        lastRetryable: isRetryable(providerError),
      },
    });
    await recordJobEvent({
      jobId: job.id,
      type: "FAILED",
      errorCode,
      errorMessage,
      httpStatus: providerError.httpStatus ?? null,
      requestedById: input.requestedById,
      metadata: { provider: "POSTIZ" },
    });
    await syncContentPostAfterJobChange(job.postId);

    throw new PostizProviderError(
      providerError.code,
      errorMessage,
      providerError.httpStatus,
      providerError.outcomeUnknown,
    );
  }
}
