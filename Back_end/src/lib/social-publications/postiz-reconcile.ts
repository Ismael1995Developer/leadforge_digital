/**
 * Reconciliação de resultado incerto (`POSTIZ_OUTCOME_UNKNOWN`).
 *
 * Quando o envio falha de um jeito ambíguo (timeout, rede, 5xx na escrita), o
 * job fica travado: repetir poderia duplicar uma publicação que talvez tenha
 * saído. A saída segura não é um botão "forçar retry" — é PERGUNTAR ao Postiz
 * o que existe de fato e decidir com base nisso:
 *
 * - achou a publicação          -> marca PUBLICADO e grava o `externalId` real;
 * - listou e não achou          -> libera o retry humano (troca a marca);
 * - não deu para determinar     -> continua BLOQUEADO.
 *
 * O viés é deliberado: um falso "não publicou" faria o operador republicar e
 * duplicar; um "indeterminado" só custa uma conferência manual. Por isso o
 * casamento exige integração + conteúdo + data dentro da janela, e qualquer
 * falha de formato/rede cai em indeterminado.
 */

import type { SocialPublicationJob } from "@prisma/client";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import { prisma } from "@backend/lib/prisma";
import { logWarn } from "@backend/lib/observability/logger";
import { recordJobEvent } from "./events";
import { syncContentPostAfterJobChange } from "./repository";
import {
  PostizProvider,
  PostizProviderError,
  type PostizRemotePost,
} from "./postiz-provider";
import { getPostizPublishTarget } from "./postiz-repository";
import { POSTIZ_OUTCOME_UNKNOWN_CODE } from "./postiz-publish";

/** Marca que substitui a de incerteza quando o Postiz confirma que nada saiu. */
export const POSTIZ_RECONCILED_ABSENT_CODE =
  "POSTIZ_RECONCILIADO_NAO_PUBLICADO";

/**
 * Janela em torno da tentativa. Generosa porque o post pode ter entrado como
 * agendado, mas ainda evita casar com um post idêntico de semanas atrás.
 */
const MATCH_WINDOW_MS = 6 * 60 * 60 * 1000;

export type PostizReconcileOutcome =
  | "PUBLICADO"
  | "NAO_PUBLICADO"
  | "INDETERMINADO";

export interface PostizReconcileResult {
  outcome: PostizReconcileOutcome;
  job: SocialPublicationJob;
  message: string;
}

interface PostizPostLister {
  listRecentPosts(window: {
    from: Date;
    to: Date;
  }): Promise<PostizRemotePost[]>;
}

interface PostizChannelResolver {
  listChannels(
    groupId: string,
  ): Promise<Awaited<ReturnType<PostizProvider["listChannels"]>>>;
}

/**
 * O Postiz devolve o conteúdo como HTML (`<p>...</p>`), então comparar a
 * string crua com o texto do post falharia sempre. Compara-se o texto visível.
 */
export function normalizeContentForMatch(value: string | null): string {
  if (!value) return "";
  return value
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export interface ClassifyInput {
  posts: PostizRemotePost[];
  externalIntegrationId: string;
  content: string;
  anchor: Date;
}

/**
 * Decide o desfecho a partir do que o Postiz listou. Função pura — o teto de
 * segurança do mecanismo mora aqui.
 */
export function classifyReconciliation(input: ClassifyInput): {
  outcome: PostizReconcileOutcome;
  externalPostId?: string;
} {
  const wanted = normalizeContentForMatch(input.content);
  const candidates = input.posts.filter(
    (post) =>
      post.integrationId === input.externalIntegrationId &&
      normalizeContentForMatch(post.content) === wanted,
  );

  const dated = candidates.filter(
    (post) =>
      post.publishedAt &&
      Math.abs(post.publishedAt.getTime() - input.anchor.getTime()) <=
        MATCH_WINDOW_MS,
  );
  if (dated.length > 0) {
    return { outcome: "PUBLICADO", externalPostId: dated[0].id };
  }

  // Casou conteúdo+integração mas sem data utilizável: não dá para afirmar que
  // é ESTA tentativa nem que nada saiu. Fica bloqueado.
  if (candidates.some((post) => !post.publishedAt)) {
    return { outcome: "INDETERMINADO" };
  }

  return { outcome: "NAO_PUBLICADO" };
}

export async function reconcilePostizOutcome(input: {
  jobId: string;
  tenantId: string;
  space: string;
  requestedById: string;
  lister?: PostizPostLister;
  channelResolver?: PostizChannelResolver;
}): Promise<PostizReconcileResult> {
  const job = await prisma.socialPublicationJob.findFirst({
    where: { id: input.jobId, tenantId: input.tenantId, space: input.space },
  });
  if (!job) throw new NotFoundError("Job de publicação não encontrado.");

  if (job.externalId) {
    return {
      outcome: "PUBLICADO",
      job,
      message: "Este job já tem publicação registrada no Postiz.",
    };
  }
  if (job.lastErrorCode !== POSTIZ_OUTCOME_UNKNOWN_CODE) {
    throw new BadRequestError(
      "Este job não está com resultado incerto — não há o que reconciliar.",
    );
  }

  const post = await prisma.contentPost.findUniqueOrThrow({
    where: { id: job.postId },
  });
  const content = post.description?.trim() ?? "";

  const provider = new PostizProvider();
  const target = await getPostizPublishTarget(
    {
      tenantId: job.tenantId,
      space: job.space,
      clientId: job.clientId,
    },
    "FACEBOOK",
    input.channelResolver ?? provider,
  );

  // A janela consultada é a MESMA usada no casamento por data — pedir mais
  // que isso só traria posts que seriam descartados depois.
  const anchor = job.claimedAt ?? job.updatedAt;
  let posts: PostizRemotePost[];
  try {
    posts = await (input.lister ?? provider).listRecentPosts({
      from: new Date(anchor.getTime() - MATCH_WINDOW_MS),
      to: new Date(anchor.getTime() + MATCH_WINDOW_MS),
    });
  } catch (error) {
    // Não conseguir perguntar NUNCA vira "não publicou".
    if (error instanceof PostizProviderError) {
      await logWarn({
        scope: "social-publications.postiz",
        action: "reconcile-list-failed",
        message: error.message,
        statusCode: error.httpStatus,
        tenantId: job.tenantId,
        space: job.space,
        metadata: { jobId: job.id, providerStatus: error.code },
      });
    }
    return {
      outcome: "INDETERMINADO",
      job,
      message:
        "Não foi possível consultar o Postiz agora. O envio segue bloqueado; tente reconciliar de novo mais tarde.",
    };
  }

  const verdict = classifyReconciliation({
    posts,
    externalIntegrationId: target.externalIntegrationId,
    content,
    anchor,
  });

  if (verdict.outcome === "PUBLICADO" && verdict.externalPostId) {
    const updated = await prisma.socialPublicationJob.update({
      where: { id: job.id },
      data: {
        status: "PUBLICADO",
        externalId: verdict.externalPostId,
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
      externalId: verdict.externalPostId,
      requestedById: input.requestedById,
      metadata: { provider: "POSTIZ", reconciled: true },
    });
    await syncContentPostAfterJobChange(job.postId);
    return {
      outcome: "PUBLICADO",
      job: updated,
      message:
        "A publicação existia no Postiz. O job foi marcado como publicado — não reenvie.",
    };
  }

  if (verdict.outcome === "NAO_PUBLICADO") {
    const updated = await prisma.socialPublicationJob.update({
      where: { id: job.id },
      data: {
        lastErrorCode: POSTIZ_RECONCILED_ABSENT_CODE,
        lastErrorMessage:
          "Conferido no Postiz: a publicação não foi criada. Pode tentar novamente.",
        lastRetryable: true,
      },
    });
    await recordJobEvent({
      jobId: job.id,
      type: "FAILED",
      errorCode: POSTIZ_RECONCILED_ABSENT_CODE,
      errorMessage: "Reconciliação: publicação inexistente no Postiz.",
      requestedById: input.requestedById,
      metadata: { provider: "POSTIZ", reconciled: true },
    });
    return {
      outcome: "NAO_PUBLICADO",
      job: updated,
      message:
        "Conferido no Postiz: nada foi publicado. O retry está liberado para este job.",
    };
  }

  return {
    outcome: "INDETERMINADO",
    job,
    message:
      "O Postiz respondeu, mas não foi possível determinar se a publicação saiu. O envio segue bloqueado.",
  };
}
