/**
 * Repositório da Publicação Social (Calendário Editorial × n8n) —
 * persistência no PostgreSQL (Prisma). Um job por canal (Facebook/Instagram)
 * de um ContentPost aprovado. Claim atômico via SQL raw (`$queryRaw` +
 * `FOR UPDATE SKIP LOCKED`/compare-and-swap no WHERE) — não há precedente
 * disso no domínio de negócio do projeto, mas é indispensável aqui: webhook
 * manual e agendador do n8n concorrem sobre o MESMO job (ver
 * docs do plano). Mesmo padrão de `$queryRaw`/`Prisma.sql` já usado em
 * lib/whatsapp/inbox/metrics.ts.
 */

import { Prisma } from "@prisma/client";
import type { ContentPost, SocialPublicationJob } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { NotFoundError, ConflictError } from "@backend/lib/api";
import {
  computeAggregateStatus,
  type AggregatePublicationStatus,
  type SocialPublicationJobStatusValue,
} from "./aggregate";
import { canTransitionJobStatus } from "./job-transitions";
import { isRetryableHttpError, computeRetryDelaySeconds } from "./retry-policy";
import { channelToIntegrationPlatform } from "./channel-mapping";
import { recordJobEvent } from "./events";
import { dispatchManualPublish } from "./dispatch";

// ---------------------------------------------------------------------------
// Agendamento (chamado pelo repositório do Calendário Editorial ao
// criar/atualizar um post aprovado — ver lib/calendario-editorial/repository.ts)
// ---------------------------------------------------------------------------

/**
 * Sincroniza os jobs de um post com o `channels` atual: cria job pros canais
 * novos, atualiza `scheduledAt` dos jobs ainda AGENDADO, remove jobs de
 * canais desmarcados (só se ainda AGENDADO). Nunca mexe em job
 * PROCESSANDO/PUBLICADO/FALHA. Se o post não está mais APROVADO ou perdeu
 * todos os canais, remove os jobs AGENDADO restantes (não retifica os que já
 * estão em voo).
 */
export async function scheduleChannelJobs(postId: string): Promise<void> {
  const post = await prisma.contentPost.findUnique({
    where: { id: postId },
    select: {
      id: true,
      tenantId: true,
      space: true,
      clientId: true,
      status: true,
      channels: true,
      scheduledAt: true,
      date: true,
    },
  });
  if (!post) return;

  if (post.status !== "APROVADO" || post.channels.length === 0) {
    await prisma.socialPublicationJob.deleteMany({
      where: { postId: post.id, status: "AGENDADO" },
    });
    return;
  }

  const scheduledAt = post.scheduledAt ?? post.date;
  const existingJobs = await prisma.socialPublicationJob.findMany({
    where: { postId: post.id },
    select: { id: true, channel: true, status: true },
  });
  const existingByChannel = new Map(existingJobs.map((j) => [j.channel, j]));
  const selectedChannels = new Set(post.channels);

  for (const channel of post.channels) {
    const existing = existingByChannel.get(channel);
    if (!existing) {
      await prisma.socialPublicationJob.create({
        data: {
          tenantId: post.tenantId,
          space: post.space,
          postId: post.id,
          clientId: post.clientId,
          channel,
          scheduledAt,
        },
      });
    } else if (existing.status === "AGENDADO") {
      await prisma.socialPublicationJob.update({
        where: { id: existing.id },
        data: { scheduledAt },
      });
    }
  }

  for (const job of existingJobs) {
    if (!selectedChannels.has(job.channel) && job.status === "AGENDADO") {
      await prisma.socialPublicationJob.delete({ where: { id: job.id } });
    }
  }
}

// ---------------------------------------------------------------------------
// Claim atômico — n8n reivindica jobs via /api/internal/social-publications/*
// ---------------------------------------------------------------------------

/**
 * Reivindica até `limit` jobs vencidos de uma vez (Schedule Trigger, 1x/min).
 * `FOR UPDATE SKIP LOCKED` evita que chamadas concorrentes (ex.: dois
 * disparos do cron sobrepostos) reivindiquem a mesma linha — cada uma pega um
 * subconjunto disjunto. `attempts < "maxAttempts"` exclui jobs que já
 * esgotaram o orçamento de tentativas (ficam FALHA só quando o n8n confirma
 * via jobs/:id/failed com retryable=false ou attempts esgotado).
 */
/**
 * Cliente que fez opt-in explícito no Postiz sai da fila do n8n. Sem esta
 * exclusão os dois executores publicariam o MESMO job (o cron do n8n reivindica
 * por vencimento, sem saber de provider), gerando publicação duplicada. A
 * condição espelha `providerModeFromMapping` (postiz-repository.ts): só exclui
 * com vínculo POSTIZ vivo, CONNECTED e flag ativa — qualquer outro caso
 * continua LEGACY e é reivindicado como sempre.
 *
 * `::text` NÃO é decoração: sem o cast, o Postgres compara o literal contra o
 * enum `IntegrationPlatform` e aborta com 22P02 se o valor POSTIZ ainda não
 * existir no banco. Como esta query é do caminho LEGACY, isso derrubaria a
 * publicação do n8n em qualquer janela em que o código suba antes da
 * migration. Comparar como texto devolve zero linhas nesse cenário — que é
 * exatamente o comportamento correto: sem o enum, não há cliente POSTIZ.
 */
const NOT_POSTIZ_CLIENT = Prisma.sql`
  NOT EXISTS (
    SELECT 1 FROM "ClientIntegration" ci
    WHERE ci."clientId" = "SocialPublicationJob"."clientId"
      AND ci."platform"::text = 'POSTIZ'
      AND ci."status" = 'CONNECTED'
      AND ci."deletedAt" IS NULL
      AND ci."config"->>'publishingProvider' = 'POSTIZ'
  )
`;

export async function claimDueJobs(input: {
  limit: number;
  workerId: string;
}): Promise<SocialPublicationJob[]> {
  return prisma.$queryRaw<SocialPublicationJob[]>(Prisma.sql`
    UPDATE "SocialPublicationJob"
    SET status = 'PROCESSANDO',
        "claimedAt" = now(),
        "claimedBy" = ${input.workerId},
        attempts = attempts + 1,
        "updatedAt" = now()
    WHERE id IN (
      SELECT id FROM "SocialPublicationJob"
      WHERE status = 'AGENDADO'
        AND "scheduledAt" <= now()
        AND attempts < "maxAttempts"
        AND ${NOT_POSTIZ_CLIENT}
      ORDER BY "scheduledAt" ASC
      LIMIT ${input.limit}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING *
  `);
}

/**
 * Reivindica UM job específico (Webhook Trigger manual — "Executar agora",
 * teste, reprocessamento). Compare-and-swap atômico via WHERE: 0 linhas
 * devolvidas = já reivindicado por outra chamada concorrente (webhook +
 * agendador no mesmo job) ou indisponível — é exatamente isso que resolve o
 * duplo-clique e a corrida webhook×agendador.
 */
export async function claimOneJob(input: {
  jobId: string;
  workerId: string;
}): Promise<SocialPublicationJob | null> {
  const rows = await prisma.$queryRaw<SocialPublicationJob[]>(Prisma.sql`
    UPDATE "SocialPublicationJob"
    SET status = 'PROCESSANDO',
        "claimedAt" = now(),
        "claimedBy" = ${input.workerId},
        attempts = attempts + 1,
        "updatedAt" = now()
    WHERE id = ${input.jobId}
      AND status = 'AGENDADO'
      AND attempts < "maxAttempts"
      AND ${NOT_POSTIZ_CLIENT}
    RETURNING *
  `);
  return rows[0] ?? null;
}

// ---------------------------------------------------------------------------
// Callbacks do n8n — /api/internal/social-publications/jobs/:id/published|failed
// ---------------------------------------------------------------------------

/**
 * Reflete o resultado agregado dos jobs no ContentPost legado (status geral,
 * publishedAt, publishError) — mantém a aba Publicações/calendário coerentes
 * sem persistir o estado "parcial" em lugar nenhum (é sempre recomputado
 * aqui a partir dos jobs atuais).
 */
export async function syncContentPostAfterJobChange(
  postId: string,
): Promise<void> {
  const jobs = await prisma.socialPublicationJob.findMany({
    where: { postId },
    select: { channel: true, status: true, lastErrorMessage: true },
  });
  if (jobs.length === 0) return;

  const aggregate: AggregatePublicationStatus = computeAggregateStatus(
    jobs.map((j) => ({ status: j.status as SocialPublicationJobStatusValue })),
  );

  if (aggregate === "PUBLICADO") {
    await prisma.contentPost.update({
      where: { id: postId },
      data: {
        status: "PUBLICADO",
        publishedAt: new Date(),
        publishError: null,
      },
    });
    return;
  }

  if (aggregate === "FALHA" || aggregate === "PARCIAL") {
    const summary = jobs
      .filter((j) => j.status === "FALHA" && j.lastErrorMessage)
      .map((j) => `${j.channel}: ${j.lastErrorMessage}`)
      .join(" | ");
    await prisma.contentPost.update({
      where: { id: postId },
      data: { publishError: summary || null },
    });
  }
}

export interface MarkJobPublishedInput {
  jobId: string;
  /** Precisa bater com job.postId — nunca confiar só no jobId da URL (defesa contra callback pro job errado). */
  publicationId: string;
  platform: SocialPublicationJob["channel"];
  idempotencyKey: string;
  externalId?: string | null;
  containerId?: string | null;
  /** Link público real da publicação — informado pelo n8n (tem o permalink da resposta da Graph API); a OS não tenta construir isso a partir do externalId. */
  permalinkUrl?: string | null;
  publishedAt: Date;
  automationId?: string | null;
  metaResponse?: unknown;
}

function assertJobMatchesCallback(
  job: SocialPublicationJob,
  input: { publicationId: string; platform: SocialPublicationJob["channel"] },
): void {
  if (job.postId !== input.publicationId || job.channel !== input.platform) {
    throw new ConflictError(
      "publicationId/platform não correspondem a este job.",
    );
  }
}

/** Callback de sucesso do n8n. Idempotente: mesma idempotencyKey + já PUBLICADO devolve o job sem reprocessar. */
export async function markJobPublished(
  input: MarkJobPublishedInput,
): Promise<SocialPublicationJob> {
  const job = await prisma.socialPublicationJob.findUnique({
    where: { id: input.jobId },
  });
  if (!job) throw new NotFoundError("Job de publicação não encontrado.");
  assertJobMatchesCallback(job, input);

  if (
    job.status === "PUBLICADO" &&
    job.idempotencyKey === input.idempotencyKey
  ) {
    return job;
  }
  if (job.idempotencyKey !== input.idempotencyKey) {
    throw new ConflictError(
      "idempotencyKey não confere com a tentativa atual do job.",
    );
  }
  if (
    !canTransitionJobStatus(
      job.status as SocialPublicationJobStatusValue,
      "published",
    )
  ) {
    throw new ConflictError(
      `Job não está em PROCESSANDO (status atual: ${job.status}).`,
    );
  }

  const updated = await prisma.socialPublicationJob.update({
    where: { id: job.id },
    data: {
      status: "PUBLICADO",
      externalId: input.externalId ?? null,
      containerId: input.containerId ?? null,
      permalinkUrl: input.permalinkUrl ?? null,
      publishedAt: input.publishedAt,
      lastErrorCode: null,
      lastErrorMessage: null,
      lastHttpStatus: null,
      lastRetryable: null,
    },
  });

  await recordJobEvent({
    jobId: job.id,
    type: "PUBLISHED",
    automationId: input.automationId,
    externalId: input.externalId,
    metadata: input.metaResponse,
  });
  await syncContentPostAfterJobChange(job.postId);

  return updated;
}

export interface MarkJobFailedInput {
  jobId: string;
  /** Precisa bater com job.postId — nunca confiar só no jobId da URL. */
  publicationId: string;
  platform: SocialPublicationJob["channel"];
  idempotencyKey: string;
  errorCode: string;
  errorMessage: string;
  /** Classificação do n8n — a OS reclassifica quando `metaStatusCode` vem preenchido (ver isRetryableHttpError). */
  retryable: boolean;
  metaStatusCode?: number | null;
  failedAt: Date;
  automationId?: string | null;
  metaResponse?: unknown;
}

/** Callback de falha do n8n. Reagenda automaticamente se for retryable e ainda houver tentativas; senão marca FALHA (exige correção manual/retry). */
export async function markJobFailed(
  input: MarkJobFailedInput,
): Promise<SocialPublicationJob> {
  const job = await prisma.socialPublicationJob.findUnique({
    where: { id: input.jobId },
  });
  if (!job) throw new NotFoundError("Job de publicação não encontrado.");
  assertJobMatchesCallback(job, input);

  if (job.status === "FALHA" && job.idempotencyKey === input.idempotencyKey) {
    return job;
  }
  if (job.idempotencyKey !== input.idempotencyKey) {
    throw new ConflictError(
      "idempotencyKey não confere com a tentativa atual do job.",
    );
  }
  if (
    !canTransitionJobStatus(
      job.status as SocialPublicationJobStatusValue,
      "failed",
    )
  ) {
    throw new ConflictError(
      `Job não está em PROCESSANDO (status atual: ${job.status}).`,
    );
  }

  // A OS decide a política de retry quando tem HTTP status pra classificar;
  // sem status (ex.: erro de validação da Meta sem código HTTP claro), confia
  // no `retryable` que o n8n reportou.
  const effectiveRetryable =
    input.metaStatusCode != null
      ? isRetryableHttpError({ httpStatus: input.metaStatusCode })
      : input.retryable;
  const willRetry = effectiveRetryable && job.attempts < job.maxAttempts;

  const updated = await prisma.socialPublicationJob.update({
    where: { id: job.id },
    data: {
      status: willRetry ? "AGENDADO" : "FALHA",
      scheduledAt: willRetry
        ? new Date(Date.now() + computeRetryDelaySeconds(job.attempts) * 1000)
        : job.scheduledAt,
      claimedAt: null,
      claimedBy: null,
      lastErrorCode: input.errorCode,
      lastErrorMessage: input.errorMessage,
      lastHttpStatus: input.metaStatusCode ?? null,
      lastRetryable: effectiveRetryable,
    },
  });

  await recordJobEvent({
    jobId: job.id,
    type: "FAILED",
    automationId: input.automationId,
    httpStatus: input.metaStatusCode,
    errorCode: input.errorCode,
    errorMessage: input.errorMessage,
    metadata: input.metaResponse,
  });
  await syncContentPostAfterJobChange(job.postId);

  return updated;
}

// ---------------------------------------------------------------------------
// Leitura — /api/social-publications/:postId/status
// ---------------------------------------------------------------------------

/**
 * `space` sempre vem de `getActiveSpaceId()` no chamador (rota de sessão) —
 * mesmo padrão de escopo de `calendario-editorial/repository.ts`
 * (`getContentPostOrThrow`): filtra a query pelo espaço ativo em vez de
 * checar permissão depois de buscar, então um post/job de outro espaço
 * simplesmente não é encontrado (404), não vaza a existência dele.
 */
export async function getJobsForPost(
  postId: string,
  space: string,
): Promise<{
  post: ContentPost;
  jobs: SocialPublicationJob[];
  aggregateStatus: AggregatePublicationStatus;
}> {
  const post = await prisma.contentPost.findFirst({
    where: { id: postId, space, deletedAt: null },
  });
  if (!post) throw new NotFoundError("Post não encontrado.");

  const jobs = await prisma.socialPublicationJob.findMany({
    where: { postId },
    orderBy: { channel: "asc" },
  });
  const aggregateStatus = computeAggregateStatus(
    jobs.map((j) => ({ status: j.status as SocialPublicationJobStatusValue })),
  );
  return { post, jobs, aggregateStatus };
}

async function getJobOrThrow(
  jobId: string,
  space: string,
): Promise<SocialPublicationJob> {
  const job = await prisma.socialPublicationJob.findFirst({
    where: { id: jobId, space },
  });
  if (!job) throw new NotFoundError("Job de publicação não encontrado.");
  return job;
}

/** ClientIntegration fresca (nunca congelada no job) pro canal do job — ver channel-mapping.ts. */
export async function getIntegrationForJob(job: SocialPublicationJob) {
  const platform = channelToIntegrationPlatform(job.channel);
  return prisma.clientIntegration.findFirst({
    where: {
      tenantId: job.tenantId,
      clientId: job.clientId,
      platform,
      deletedAt: null,
    },
  });
}

/**
 * Reúne tudo que `validatePublishPreconditions` (lib/social-publications/
 * preconditions.ts) precisa pro botão "Publicar agora" — valores sempre
 * frescos (nunca cacheados no job). `hasHttpsMedia` exige mídia presente E
 * a infraestrutura de URL assinada configurada (sem isso o n8n não
 * conseguiria buscar a mídia de jeito nenhum).
 */
export async function getPublishPreconditionContext(
  jobId: string,
  space: string,
): Promise<{
  job: SocialPublicationJob;
  post: ContentPost;
  integrationStatus: "PENDING" | "CONNECTED" | "ERROR" | "DISABLED" | null;
  hasIntegrationExternalId: boolean;
  hasHttpsMedia: boolean;
}> {
  const job = await getJobOrThrow(jobId, space);
  const post = await prisma.contentPost.findUniqueOrThrow({
    where: { id: job.postId },
    include: { media: { select: { id: true } } },
  });
  const integration = await getIntegrationForJob(job);
  const baseUrl = process.env.NEXT_PUBLIC_BASE_URL ?? "";
  const mediaSecret = process.env.SOCIAL_MEDIA_URL_SECRET;
  const hasHttpsMedia =
    post.media.length > 0 &&
    baseUrl.startsWith("https://") &&
    Boolean(mediaSecret);

  return {
    job,
    post,
    integrationStatus: integration?.status ?? null,
    hasIntegrationExternalId: Boolean(integration?.externalId),
    hasHttpsMedia,
  };
}

// ---------------------------------------------------------------------------
// Ações do painel (sessão) — publish-now / retry
// ---------------------------------------------------------------------------

/**
 * "Publicar agora" — dispara o job específico pro n8n (modo manual/HIBRIDO).
 * As pré-condições (aprovado, integração ativa, mídia HTTPS, job AGENDADO)
 * são checadas pela rota (que tem o contexto pra montar
 * `validatePublishPreconditions`) antes de chamar isto; aqui só a guarda
 * otimista de estado (job ainda AGENDADO) evita disparo duplicado em corrida.
 */
export async function requestPublishNow(
  jobId: string,
  space: string,
  requestedById: string,
): Promise<SocialPublicationJob> {
  const job = await getJobOrThrow(jobId, space);
  if (job.status !== "AGENDADO") {
    throw new ConflictError(
      `Job não está pronto para publicação agora (status atual: ${job.status}).`,
    );
  }
  const post = await prisma.contentPost.findUniqueOrThrow({
    where: { id: job.postId },
  });

  await prisma.socialPublicationJob.update({
    where: { id: job.id },
    data: { requestedById },
  });

  await dispatchManualPublish({ job: { ...job, requestedById }, post });
  return prisma.socialPublicationJob.findUniqueOrThrow({
    where: { id: job.id },
  });
}

/** "Tentar novamente" — só permitido em FALHA; reseta o orçamento de tentativas (clique humano dá orçamento novo, ver plano). */
export async function retryJob(
  jobId: string,
  space: string,
  requestedById: string,
): Promise<SocialPublicationJob> {
  const job = await getJobOrThrow(jobId, space);
  if (job.status !== "FALHA") {
    throw new ConflictError(
      `Só é possível reprocessar um job em FALHA (status atual: ${job.status}).`,
    );
  }

  const reset = await prisma.socialPublicationJob.update({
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
      requestedById,
    },
  });

  const post = await prisma.contentPost.findUniqueOrThrow({
    where: { id: job.postId },
  });
  await dispatchManualPublish({ job: reset, post });
  return prisma.socialPublicationJob.findUniqueOrThrow({
    where: { id: job.id },
  });
}
