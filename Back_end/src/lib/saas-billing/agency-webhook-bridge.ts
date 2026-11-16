/**
 * Repasse do webhook do Mercado Pago da agência para a cobrança SaaS (Bug-030).
 *
 * Enquanto a agência e o SaaS dividem a MESMA aplicação no Mercado Pago, o
 * painel do MP tem uma URL só de webhook: `/api/pagamentos/webhook` (agência).
 * Sem este repasse, um Pix do LegisPro chegava lá, a agência procurava uma
 * "order" que não existe, registrava CRITICAL e respondia 200 — o SaaS nunca
 * ficava sabendo pelo webhook.
 *
 * Contrato com a rota da agência:
 * - a rota autentica a notificação (assinatura do MP) UMA vez, com o segredo
 *   da aplicação, e só então chama `forwardMercadoPagoNotification`;
 * - `{ kind: "not_saas" }` → segue o fluxo da agência sem mudança;
 * - `{ kind: "saas", ok }` → o evento foi gravado em `SaasWebhookEvent` (com a
 *   mesma chave da rota do SaaS: a mesma notificação pelas duas rotas
 *   processa uma vez) e processado por `processReceivedEvents`. `ok: false`
 *   pede à rota um 5xx, para o MP tentar de novo;
 * - erro lançado = não deu para classificar (MP indisponível): a rota
 *   responde 5xx e o MP repete.
 */

import type { PrismaClient } from "@prisma/client";
import { effectiveSaasBillingMode, type SaasBillingMode } from "./mode";
import {
  MERCADOPAGO_PROVIDER_KEY,
  mercadoPagoNotificationEvent,
  SAAS_ONLY_TOPICS,
} from "./provider/mercadopago";
import type { SaasBillingProvider } from "./provider/types";
import {
  processReceivedEvents,
  recordVerifiedEvent,
  resolveHooksFor,
} from "./webhook";

export type ForwardResult =
  | { kind: "not_saas" }
  | { kind: "saas"; ok: boolean; duplicate: boolean };

/** O tópico só existe no SaaS (a agência não usa assinatura recorrente). */
export function isSaasOnlyTopic(type: string): boolean {
  return SAAS_ONLY_TOPICS.has(type);
}

export async function forwardMercadoPagoNotification(
  db: PrismaClient,
  input: {
    provider: SaasBillingProvider | null;
    type: string;
    dataId: string;
    body: unknown;
    /** Só para o digest guardado; a rota do Nest passa o JSON reserializado. */
    rawBody: string;
    /** `ts` assinado (do `x-signature`); entra no `eventId` sem `body.id`. */
    signature: { ts: string; at: Date };
    now: Date;
    mode?: SaasBillingMode;
  },
): Promise<ForwardResult> {
  const { provider } = input;
  if (
    !provider ||
    provider.key !== MERCADOPAGO_PROVIDER_KEY ||
    !provider.resolveAttemptExternalId ||
    effectiveSaasBillingMode(input.mode) === "off"
  ) {
    return { kind: "not_saas" };
  }
  const event = mercadoPagoNotificationEvent({
    body: input.body,
    type: input.type,
    dataId: input.dataId,
    ts: input.signature.ts,
    eventTimestamp: input.signature.at,
    rawBody: input.rawBody,
  });
  const resolved = await provider.resolveAttemptExternalId(
    event,
    resolveHooksFor(db),
  );
  if (resolved === null) return { kind: "not_saas" };

  const received = await recordVerifiedEvent(db, {
    providerKey: provider.key,
    event,
    now: input.now,
  });
  if (received.duplicate || !received.eventRowId) {
    // Já entrou (pela outra rota ou por reentrega): quem gravou processa.
    return { kind: "saas", ok: true, duplicate: true };
  }
  const summary = await processReceivedEvents(db, {
    provider,
    now: input.now,
    mode: input.mode,
    onlyEventIds: [received.eventRowId],
  });
  return { kind: "saas", ok: summary.failed === 0, duplicate: false };
}
