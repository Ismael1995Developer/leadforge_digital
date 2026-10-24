/**
 * Executor dos jobs POSTIZ agendados. Existe porque esses jobs foram
 * deliberadamente excluídos da fila do n8n (ver `NOT_POSTIZ_CLIENT` em
 * repository.ts) — sem um executor próprio eles ficariam `AGENDADO` para
 * sempre.
 *
 * Não duplica o scheduler do Meta e não reimplementa o envio: só SELECIONA
 * candidatos e delega cada um a `publishPostizTextNow`, que já carrega todas
 * as barreiras de idempotência (claim atômico, `externalId`,
 * `POSTIZ_OUTCOME_UNKNOWN`), a checagem de entitlement e a revalidação da
 * integração escolhida. Duas execuções sobrepostas do cron podem selecionar o
 * mesmo job: quem perder o `updateMany` do claim recebe ConflictError e é
 * contado como `ignorados` — nunca publica duas vezes.
 *
 * O filtro SQL é o espelho exato de `NOT_POSTIZ_CLIENT`: lá o n8n exclui
 * quem tem opt-in POSTIZ, aqui só entra quem tem. As duas filas são
 * complementares e disjuntas por construção.
 *
 * Pausa pelo ciclo de vida (5B.6.2, `postiz-pausa.ts`): com POSTIZ na trava
 * do Provider Framework, cliente suspenso/cancelado não é selecionado (o LIMIT
 * nunca é gasto com quem não pode sair) e publicação vencida há mais de 24 h
 * na reativação vai para revisão manual em vez de sair sozinha.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { logWarn } from "@backend/lib/observability/logger";
import {
  flagPostizJobsForReviewAfterPause,
  postizDispatchFilterSql,
} from "./postiz-pausa";
import { PostizProviderError } from "./postiz-provider";
import {
  POSTIZ_OUTCOME_UNKNOWN_CODE,
  publishPostizTextNow,
} from "./postiz-publish";

/** Teto por execução — protege a API do Postiz e o tempo da rota de cron. */
const DEFAULT_LIMIT = 10;

export interface PostizDispatchSummary {
  selecionados: number;
  publicados: number;
  falhas: number;
  /** Perdeu o claim numa corrida, ou deixou de ser elegível no meio do caminho. */
  ignorados: number;
}

interface DueJobRow {
  id: string;
  tenantId: string;
  space: string;
}

/**
 * Jobs POSTIZ elegíveis. As condições de idempotência aparecem aqui também
 * (não só em `publishPostizTextNow`) para o scheduler nunca nem tentar um job
 * já publicado ou de resultado incerto — economiza chamada e deixa o
 * `ignorados` significar "corrida", não "bloqueado de propósito".
 *
 * `::text` no platform pelo mesmo motivo de `NOT_POSTIZ_CLIENT`: sem o cast a
 * query aborta (22P02) num banco onde o enum POSTIZ ainda não existe.
 */
export async function listDuePostizJobs(
  limit = DEFAULT_LIMIT,
): Promise<DueJobRow[]> {
  return prisma.$queryRaw<DueJobRow[]>(Prisma.sql`
    SELECT j.id, j."tenantId", j.space
    FROM "SocialPublicationJob" j
    WHERE j.status = 'AGENDADO'
      AND j."scheduledAt" <= now()
      AND j.attempts < j."maxAttempts"
      AND j.channel = 'FACEBOOK'
      AND j."externalId" IS NULL
      AND (j."lastErrorCode" IS NULL OR j."lastErrorCode" <> ${POSTIZ_OUTCOME_UNKNOWN_CODE})
      AND EXISTS (
        SELECT 1 FROM "ClientIntegration" ci
        WHERE ci."clientId" = j."clientId"
          AND ci."platform"::text = 'POSTIZ'
          AND ci."status" = 'CONNECTED'
          AND ci."deletedAt" IS NULL
          AND ci."config"->>'publishingProvider' = 'POSTIZ'
      )
      ${postizDispatchFilterSql()}
    ORDER BY j."scheduledAt" ASC
    LIMIT ${limit}
  `);
}

/**
 * Publica os jobs POSTIZ vencidos. A falha de um job nunca interrompe o lote:
 * cada erro é classificado e registrado no próprio job por
 * `publishPostizTextNow` (status/`lastErrorCode`), então aqui só é contado.
 */
export async function dispatchDuePostizJobs(
  limit = DEFAULT_LIMIT,
): Promise<PostizDispatchSummary> {
  // Vencida há mais de 24 h na reativação: revisão manual, nunca automático.
  await flagPostizJobsForReviewAfterPause();
  const due = await listDuePostizJobs(limit);
  const summary: PostizDispatchSummary = {
    selecionados: due.length,
    publicados: 0,
    falhas: 0,
    ignorados: 0,
  };

  for (const job of due) {
    try {
      await publishPostizTextNow({
        jobId: job.id,
        tenantId: job.tenantId,
        space: job.space,
        // Disparo automático: sem usuário solicitante.
        requestedById: null,
      });
      summary.publicados += 1;
    } catch (error) {
      // Erro do provider já virou estado no job (FALHA + lastErrorCode).
      if (error instanceof PostizProviderError) {
        summary.falhas += 1;
        await logWarn({
          scope: "social-publications.postiz",
          action: "scheduled-publish-failed",
          message: error.message,
          statusCode: error.httpStatus,
          tenantId: job.tenantId,
          space: job.space,
          metadata: {
            jobId: job.id,
            providerStatus: error.code,
            outcomeUnknown: error.outcomeUnknown,
          },
        });
        continue;
      }
      // Conflito de corrida/pré-condição: o job segue válido, só não era a
      // vez dele. Não conta como falha do provider.
      summary.ignorados += 1;
    }
  }

  return summary;
}
