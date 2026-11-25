/**
 * Receptor de eventos do provedor SIMULADO (Feature-015.3).
 *
 * Não é uma rota HTTP: o corpo cru e os cabeçalhos chegam como argumento. Ligar
 * uma rota pública exige `rawBody` no bootstrap do Nest, mudança transversal
 * que fica para quando houver provedor real (D3). Por isso nenhuma rota de
 * simulação existe em produção.
 *
 * Recebimento e processamento são passos separados:
 * 1. `receiveWebhook` verifica a assinatura ANTES de interpretar o corpo,
 *    recusa evento velho, e grava só o necessário (identificador, tipo,
 *    instante assinado e digest) com chave única. Evento repetido é aceito e
 *    ignorado. O corpo cru nunca é guardado nem logado.
 * 2. `processReceivedEvents` relê o estado no provedor (o corpo nunca é fonte
 *    de verdade), aplica sob trava e marca o evento. Evento fora de ordem é
 *    inofensivo: vale o estado relido, não a ordem de chegada.
 */

import type { PrismaClient } from "@prisma/client";
import { effectiveSaasBillingMode, type SaasBillingMode } from "./mode";
import { applyProviderState } from "./payments";
import { openReconciliationItem } from "./repository";
import { SaasBillingError } from "./types";
import type {
  ProviderCharge,
  ResolveHooks,
  SaasBillingProvider,
  VerifiedWebhook,
  WebhookRejection,
} from "./provider/types";
import { saasTransaction } from "./transaction";
import { notifyLegisproAfterSettlement } from "../saas-legispro-bridge/after-settlement";
import { notifyBillingAfterChange } from "./mail";
import { notifySubscribeAfterSettlement } from "../tracking/saas-subscribe";

/** Depois disto o evento sem solução deixa de ser reprocessado. */
export const MAX_WEBHOOK_PROCESSING_ATTEMPTS = 5;

/** Código auditável do erro: nunca a mensagem (pode carregar dado do provedor). */
function errorCode(error: unknown): string {
  if (error instanceof SaasBillingError) return error.code;
  if (error instanceof Error) return error.name.slice(0, 60);
  return "unknown";
}

/**
 * Registra a falha de processamento do evento. Ao esgotar as tentativas, abre
 * uma pendência de conciliação: o evento nunca fica parado e mudo. O
 * reprocessamento continua idempotente (mesmas chaves de pagamento).
 */
async function recordProcessingFailure(
  db: PrismaClient,
  event: { id: string; processingAttempts: number },
  failureCode: string,
): Promise<void> {
  const exhausted =
    event.processingAttempts + 1 >= MAX_WEBHOOK_PROCESSING_ATTEMPTS;
  await saasTransaction(db, async (tx) => {
    await tx.saasWebhookEvent.update({
      where: { id: event.id },
      data: {
        status: "failed",
        processingAttempts: { increment: 1 },
        failureCode: failureCode.slice(0, 120),
      },
    });
    if (exhausted) {
      await openReconciliationItem(tx, {
        kind: "webhook_processing_failed",
        dedupKey: `recon:webhook_processing_failed:${event.id}`,
        webhookEventId: event.id,
        detail: { failureCode: failureCode.slice(0, 120) },
      });
    }
  });
}

export type ReceiveResult =
  | { accepted: true; duplicate: boolean; eventRowId: string | null }
  | { accepted: false; reason: WebhookRejection | "disabled" };

export async function receiveWebhook(
  db: PrismaClient,
  input: {
    provider: SaasBillingProvider;
    rawBody: string;
    headers: Readonly<Record<string, string | undefined>>;
    now: Date;
    mode?: SaasBillingMode;
  },
): Promise<ReceiveResult> {
  // Desligado: nem a assinatura é olhada, e o banco não é tocado.
  if (effectiveSaasBillingMode(input.mode) === "off") {
    return { accepted: false, reason: "disabled" };
  }
  const verification = input.provider.verifyWebhook({
    rawBody: input.rawBody,
    headers: input.headers,
    now: input.now,
  });
  if (!verification.ok) {
    return { accepted: false, reason: verification.reason };
  }
  return recordVerifiedEvent(db, {
    providerKey: input.provider.key,
    event: verification.event,
    now: input.now,
  });
}

/**
 * Grava um evento JÁ autenticado (pela rota do SaaS ou, no Bug-030, pela rota
 * da agência). A chave única `(provider, eventId)` faz a mesma notificação,
 * chegando pelas duas rotas, entrar uma vez só.
 */
export async function recordVerifiedEvent(
  db: PrismaClient,
  input: { providerKey: string; event: VerifiedWebhook; now: Date },
): Promise<Extract<ReceiveResult, { accepted: true }>> {
  const { event } = input;
  const created = await db.saasWebhookEvent.createMany({
    data: [
      {
        provider: input.providerKey,
        eventId: event.eventId,
        externalId: event.externalId,
        eventType: event.eventType,
        eventTimestamp: event.eventTimestamp,
        payloadDigest: event.payloadDigest,
        receivedAt: input.now,
      },
    ],
    skipDuplicates: true,
  });
  if (created.count === 0) {
    return { accepted: true, duplicate: true, eventRowId: null };
  }
  const row = await db.saasWebhookEvent.findUnique({
    where: {
      provider_eventId: { provider: input.providerKey, eventId: event.eventId },
    },
    select: { id: true },
  });
  return { accepted: true, duplicate: false, eventRowId: row?.id ?? null };
}

/**
 * Gancho de resolução com banco (Bug-030): pagamento de assinatura recorrente
 * volta com o id da `SaasSubscription` como `external_reference`.
 */
export function resolveHooksFor(db: PrismaClient): ResolveHooks {
  return {
    async preapprovalForReference(reference) {
      const sub = await db.saasSubscription.findUnique({
        where: { id: reference },
        select: { externalSubscriptionId: true },
      });
      return sub?.externalSubscriptionId ?? null;
    },
  };
}

export interface ProcessSummary {
  processed: number;
  ignored: number;
  failed: number;
  skipped: number;
}

export async function processReceivedEvents(
  db: PrismaClient,
  options: {
    provider: SaasBillingProvider;
    now: Date;
    mode?: SaasBillingMode;
    limit?: number;
    onlyEventIds?: readonly string[];
  },
): Promise<ProcessSummary> {
  const summary: ProcessSummary = {
    processed: 0,
    ignored: 0,
    failed: 0,
    skipped: 0,
  };
  if (effectiveSaasBillingMode(options.mode) === "off") {
    return summary;
  }
  const { provider, now } = options;
  const events = await db.saasWebhookEvent.findMany({
    where: {
      provider: provider.key,
      status: { in: ["received", "failed"] },
      processingAttempts: { lt: MAX_WEBHOOK_PROCESSING_ATTEMPTS },
      ...(options.onlyEventIds
        ? { id: { in: [...options.onlyEventIds] } }
        : {}),
    },
    orderBy: { receivedAt: "asc" },
    take: options.limit ?? 100,
  });

  for (const event of events) {
    // Provedores que identificam o evento por outro id (ex.: Mercado Pago)
    // traduzem para a cobrança local por releitura, fora de transação.
    let lookupId = event.externalId;
    if (provider.resolveAttemptExternalId) {
      try {
        const resolved = await provider.resolveAttemptExternalId(
          {
            eventId: event.eventId,
            externalId: event.externalId,
            eventType: event.eventType,
            eventTimestamp: event.eventTimestamp,
            payloadDigest: event.payloadDigest,
          },
          resolveHooksFor(db),
        );
        if (resolved === null) {
          await db.saasWebhookEvent.update({
            where: { id: event.id },
            data: {
              status: "ignored",
              processedAt: now,
              processingAttempts: { increment: 1 },
              failureCode: "event_not_billing",
            },
          });
          summary.ignored += 1;
          continue;
        }
        lookupId = resolved;
      } catch (error) {
        await recordProcessingFailure(
          db,
          event,
          `provider_unavailable:${errorCode(error)}`,
        );
        summary.failed += 1;
        continue;
      }
    }

    const attempt = lookupId.endsWith(":*")
      ? await db.saasPaymentAttempt.findFirst({
          where: {
            provider: provider.key,
            externalId: { startsWith: lookupId.slice(0, -1) },
          },
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            subscriptionId: true,
            chargeId: true,
            externalId: true,
            amountCents: true,
          },
        })
      : await db.saasPaymentAttempt.findUnique({
          where: {
            provider_externalId: {
              provider: provider.key,
              externalId: lookupId,
            },
          },
          select: {
            id: true,
            subscriptionId: true,
            chargeId: true,
            externalId: true,
            amountCents: true,
          },
        });

    // O evento pode chegar antes de a tentativa gravar o identificador externo:
    // tenta de novo até o limite; depois vira pendência de conciliação.
    if (!attempt) {
      const exhausted =
        event.processingAttempts + 1 >= MAX_WEBHOOK_PROCESSING_ATTEMPTS;
      if (exhausted) {
        await saasTransaction(db, async (tx) => {
          await openReconciliationItem(tx, {
            kind: "unknown_attempt",
            dedupKey: `recon:unknown_attempt:${event.id}`,
            webhookEventId: event.id,
            detail: { externalId: event.externalId },
          });
          await tx.saasWebhookEvent.update({
            where: { id: event.id },
            data: {
              status: "ignored",
              processedAt: now,
              processingAttempts: { increment: 1 },
              failureCode: "attempt_not_found",
            },
          });
        });
        summary.ignored += 1;
      } else {
        await db.saasWebhookEvent.update({
          where: { id: event.id },
          data: {
            status: "failed",
            processingAttempts: { increment: 1 },
            failureCode: "attempt_not_found",
          },
        });
        summary.failed += 1;
      }
      continue;
    }

    // Releitura no provedor, fora de transação. O corpo do evento não vale.
    let provided: ProviderCharge;
    try {
      provided = await provider.getCharge(attempt.externalId ?? lookupId, {
        amountCents: attempt.amountCents,
      });
    } catch (error) {
      await recordProcessingFailure(
        db,
        event,
        `provider_unavailable:${errorCode(error)}`,
      );
      summary.failed += 1;
      continue;
    }

    try {
      const done = await saasTransaction(db, async (tx) => {
        // Dois processadores no mesmo evento: o segundo pula.
        const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "SaasWebhookEvent"
          WHERE "id" = ${event.id} AND "status" IN ('received', 'failed')
          FOR UPDATE SKIP LOCKED`;
        if (locked.length === 0) return false;
        await applyProviderState(tx, {
          attemptId: attempt.id,
          providerCharge: provided,
          now,
          source: "provider_webhook",
          webhookEventId: event.id,
        });
        await tx.saasWebhookEvent.update({
          where: { id: event.id },
          data: {
            status: "processed",
            processedAt: now,
            processingAttempts: { increment: 1 },
            failureCode: null,
          },
        });
        return true;
      });
      if (done) {
        summary.processed += 1;
        // Pós-commit, sem esperar: libera os módulos no Legispro na hora.
        notifyLegisproAfterSettlement(attempt.subscriptionId);
        // E-mail de pagamento confirmado/falha (033.A6), sem esperar nem lançar.
        notifyBillingAfterChange(db, attempt.subscriptionId);
        // Feature-061: Subscribe da primeira cobrança paga, sem esperar.
        notifySubscribeAfterSettlement(db, attempt.subscriptionId);
      } else summary.skipped += 1;
    } catch (error) {
      await recordProcessingFailure(
        db,
        event,
        `processing_error:${errorCode(error)}`,
      );
      summary.failed += 1;
    }
  }
  return summary;
}
