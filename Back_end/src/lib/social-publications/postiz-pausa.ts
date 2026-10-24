/**
 * Pausa de publicação Postiz pelo ciclo de vida (5B.6.2).
 *
 * A "suspensão" do Postiz é INTERNA: a operação SUSPEND/REACTIVATE do
 * Provider Framework (adapter sem rede, `provedores/postiz-interno.ts`) é o
 * estado, e quem o respeita é a publicação:
 *
 *  - SUSPENDED / CANCELLED → pausado: o dispatcher não seleciona o cliente
 *    (o SQL o exclui — o LIMIT do lote nunca é gasto com quem não pode sair,
 *    então ninguém passa fome), "Publicar agora" e "Tentar novamente" recusam;
 *  - READ_ONLY / AWAITING_PAYMENT → mantém como está: publicação já agendada
 *    de cliente ligado continua (e quem estava pausado continua pausado até
 *    pagar — mesma regra do Bolten);
 *  - reativado: publicação que já tinha vencido há MAIS de 24 h na hora da
 *    reativação NÃO sai sozinha — vira FALHA com o código de revisão e só
 *    sai pelo "Tentar novamente" de uma pessoa.
 *
 * Pausado = há SUSPEND/CANCEL PENDENTE do cliente no Postiz (o ciclo já pediu;
 * vale na hora, sem esperar o executor) OU a última operação APLICADA da
 * conta vinculada é SUSPEND/CANCEL.
 *
 * Só age com POSTIZ em `PROVIDER_OPERATIONS_ENABLED`: lista vazia = efeito
 * zero (nem leitura). A fila legada do n8n não é tocada.
 */

import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { providerOperationsEnabledFor } from "@backend/lib/provedores/flag";
import { getProviderDefinition } from "@backend/lib/provedores/registry";
import { recordJobEvent } from "./events";
import { syncContentPostAfterJobChange } from "./repository";

type Db = PrismaClient | Prisma.TransactionClient;

/** Publicação vencida durante a pausa: só sai com revisão humana. */
export const POSTIZ_REVIEW_AFTER_PAUSE_CODE = "POSTIZ_REVISAO_POS_PAUSA";
export const POSTIZ_REVIEW_AFTER_PAUSE_MESSAGE =
  "Publicação vencida há mais de 24 h quando o cliente foi reativado. Revise o conteúdo e use “Tentar novamente” para publicar.";
export const POSTIZ_PAUSED_MESSAGE =
  "A publicação deste cliente está pausada (cliente suspenso ou cancelado).";
const STALE_HOURS = 24;

/** A pausa só existe com o Postiz no registry E na trava do framework. */
export function postizPauseActive(): boolean {
  return (
    getProviderDefinition("POSTIZ") !== null &&
    providerOperationsEnabledFor("POSTIZ")
  );
}

/** O cliente está com a publicação Postiz pausada pelo ciclo de vida? */
export async function isPostizClientPaused(
  scope: { tenantId: string; space: string; clientId: string },
  db: Db = prisma,
): Promise<boolean> {
  if (!postizPauseActive()) return false;
  const base = {
    tenantId: scope.tenantId,
    space: scope.space,
    platform: "POSTIZ" as const,
  };
  const pending = await db.providerOperation.findFirst({
    where: {
      ...base,
      clientId: scope.clientId,
      status: "PENDING",
      kind: { in: ["SUSPEND", "CANCEL"] },
    },
    select: { id: true },
  });
  if (pending) return true;
  const binding = await db.clientIntegration.findFirst({
    where: {
      ...base,
      clientId: scope.clientId,
      deletedAt: null,
      externalId: { not: null },
    },
    select: { externalId: true },
  });
  if (!binding?.externalId) return false;
  // Mesma ordem do estado aplicado do planner (`planForBinding`).
  const last = await db.providerOperation.findFirst({
    where: { ...base, externalRef: binding.externalId, status: "APPLIED" },
    orderBy: [{ confirmedAt: "desc" }, { createdAt: "desc" }],
    select: { kind: true },
  });
  return last?.kind === "SUSPEND" || last?.kind === "CANCEL";
}

/**
 * Última operação APLICADA da conta Postiz vinculada ao cliente do job `j`
 * (mesma ordem de `isPostizClientPaused`). Usa o alias `j` do dispatcher.
 */
const LAST_APPLIED = (column: "kind" | "appliedAt") => Prisma.sql`(
  SELECT po.${Prisma.raw(column === "kind" ? "kind::text" : `"appliedAt"`)}
  FROM "ProviderOperation" po
  JOIN "ClientIntegration" pci
    ON pci."clientId" = j."clientId"
   AND pci."platform"::text = 'POSTIZ'
   AND pci."deletedAt" IS NULL
   AND pci."externalId" IS NOT NULL
  WHERE po."tenantId" = j."tenantId"
    AND po.space = j.space
    AND po."platform"::text = 'POSTIZ'
    AND po."externalRef" = pci."externalId"
    AND po.status = 'APPLIED'
  ORDER BY po."confirmedAt" DESC, po."createdAt" DESC
  LIMIT 1
)`;

/**
 * Filtro do dispatcher: exclui cliente pausado e publicação que espera
 * revisão. Vazio sem a trava (efeito zero).
 */
export function postizDispatchFilterSql(): Prisma.Sql {
  if (!postizPauseActive()) return Prisma.empty;
  return Prisma.sql`
      AND NOT EXISTS (
        SELECT 1 FROM "ProviderOperation" pp
        WHERE pp."tenantId" = j."tenantId"
          AND pp.space = j.space
          AND pp."clientId" = j."clientId"
          AND pp."platform"::text = 'POSTIZ'
          AND pp.status = 'PENDING'
          AND pp.kind IN ('SUSPEND', 'CANCEL')
      )
      AND COALESCE(${LAST_APPLIED("kind")}, '') NOT IN ('SUSPEND', 'CANCEL')
      AND NOT (
        COALESCE(${LAST_APPLIED("kind")}, '') = 'REACTIVATE'
        AND j."scheduledAt" < ${LAST_APPLIED("appliedAt")} - interval '${Prisma.raw(String(STALE_HOURS))} hours'
      )`;
}

/**
 * Publicações AGENDADAS que já estavam vencidas há mais de 24 h quando o
 * cliente foi reativado: viram FALHA com o código de revisão (CAS no status —
 * corrida com outro envio não sobrescreve nada). Sem a trava, nada acontece.
 */
export async function flagPostizJobsForReviewAfterPause(): Promise<number> {
  if (!postizPauseActive()) return 0;
  const rows = await prisma.$queryRaw<{ id: string; postId: string }[]>(
    Prisma.sql`
      SELECT j.id, j."postId"
      FROM "SocialPublicationJob" j
      WHERE j.status = 'AGENDADO'
        AND j."externalId" IS NULL
        AND EXISTS (
          SELECT 1 FROM "ClientIntegration" ci
          WHERE ci."clientId" = j."clientId"
            AND ci."platform"::text = 'POSTIZ'
            AND ci."status" = 'CONNECTED'
            AND ci."deletedAt" IS NULL
            AND ci."config"->>'publishingProvider' = 'POSTIZ'
        )
        AND COALESCE(${LAST_APPLIED("kind")}, '') = 'REACTIVATE'
        AND j."scheduledAt" < ${LAST_APPLIED("appliedAt")} - interval '${Prisma.raw(String(STALE_HOURS))} hours'
      LIMIT 100
    `,
  );
  let flagged = 0;
  for (const row of rows) {
    const done = await prisma.socialPublicationJob.updateMany({
      where: { id: row.id, status: "AGENDADO", externalId: null },
      data: {
        status: "FALHA",
        lastErrorCode: POSTIZ_REVIEW_AFTER_PAUSE_CODE,
        lastErrorMessage: POSTIZ_REVIEW_AFTER_PAUSE_MESSAGE,
        lastHttpStatus: null,
        lastRetryable: false,
      },
    });
    if (done.count !== 1) continue;
    flagged += 1;
    await recordJobEvent({
      jobId: row.id,
      type: "FAILED",
      errorCode: POSTIZ_REVIEW_AFTER_PAUSE_CODE,
      errorMessage: POSTIZ_REVIEW_AFTER_PAUSE_MESSAGE,
      requestedById: null,
      metadata: { provider: "POSTIZ" },
    });
    await syncContentPostAfterJobChange(row.postId);
  }
  return flagged;
}
