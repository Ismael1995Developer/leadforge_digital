/**
 * Subscribe da assinatura SaaS (Feature-061), pelo servidor.
 *
 * Toda cobrança é da LeadForge Digital: LegisPro (`erp_juridico`) e Flow
 * (`leadforge_flow`) vão ao pixel institucional, pelo `sendMetaCapiStoredEvent`
 * (token `META_CAPI_ACCESS_TOKEN`). O produto aparece em `content_ids` e
 * `content_category` para separar os dois nos relatórios.
 *
 * 1. Na contratação, `rememberSubscribeAttribution` grava no livro
 *    (`SaasBillingEvent`) o aceite de marketing, fbp/fbc e o user-agent. Sem
 *    aceite, nada é gravado e nada é enviado depois. IP não é guardado.
 * 2. Depois que o pagamento é confirmado (webhook do Mercado Pago ou
 *    conciliação), `notifySubscribeAfterSettlement` confere no banco a
 *    PRIMEIRA cobrança paga da assinatura e envia uma vez só: a chave
 *    `meta:subscribe:<assinatura>` é única. Renovação, upgrade e nova
 *    tentativa caem na mesma chave e não repetem. O Pix pago com a aba
 *    fechada sai por aqui.
 *
 * O `event_id` (`subscribe:<cobrança>`) é o mesmo do Pixel no navegador, para
 * a Meta deduplicar. Nunca lança: medição não derruba pagamento.
 */

import type { PrismaClient } from "@prisma/client";
import {
  isMetaCapiStoredDispatchReady,
  sendMetaCapiStoredEvent,
  validMetaBrowserId,
} from "./metaCapi";

export const SAAS_SUBSCRIBE_PRODUCTS = ["erp_juridico", "leadforge_flow"];

/** A Meta não aceita evento com mais de 7 dias. */
const META_EVENT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const USER_AGENT_MAX = 500;

type Db = Pick<
  PrismaClient,
  "saasBillingEvent" | "saasSubscription" | "saasCharge"
>;

export type SaasSubscribeOutcome =
  | "sent"
  | "skipped"
  | "failed"
  | "already_sent"
  | "not_eligible"
  | "no_consent";

export function saasSubscribeEventId(chargeId: string): string {
  return `subscribe:${chargeId}`;
}

const attributionKey = (subscriptionId: string) =>
  `meta:attribution:${subscriptionId}`;
const subscribeKey = (subscriptionId: string) =>
  `meta:subscribe:${subscriptionId}`;
const resultKey = (subscriptionId: string) =>
  `meta:subscribe:result:${subscriptionId}`;

const SOURCE_PATH: Record<string, string> = {
  erp_juridico: "/checkout?produto=erp_juridico",
  leadforge_flow: "/conta/plano?produto=leadforge_flow",
};

export function saasSubscribeCustomData(input: {
  productKey: string;
  packageCode: string;
  billingCycle: string;
  amountCents: number;
}): Record<string, unknown> {
  return {
    value: input.amountCents / 100,
    currency: "BRL",
    content_name: input.packageCode,
    content_ids: [
      `${input.productKey}:${input.packageCode}:${input.billingCycle}`,
    ],
    content_type: "product",
    content_category: input.productKey,
  };
}

/**
 * Guarda a decisão de marketing tomada na contratação. Sem aceite, não grava.
 * Repetir a contratação (mesma assinatura) não duplica.
 */
export async function rememberSubscribeAttribution(
  db: Pick<PrismaClient, "saasBillingEvent">,
  input: {
    subscriptionId: string;
    marketingConsent: boolean;
    fbp: string | null | undefined;
    fbc: string | null | undefined;
    userAgent: string | null | undefined;
  },
): Promise<void> {
  try {
    if (!input.marketingConsent) return;
    const userAgent = input.userAgent?.trim().slice(0, USER_AGENT_MAX) || null;
    await db.saasBillingEvent.createMany({
      data: [
        {
          subscriptionId: input.subscriptionId,
          source: "customer",
          dedupKey: attributionKey(input.subscriptionId),
          type: "meta_attribution",
          safeFields: {
            marketingConsent: true,
            fbp: validMetaBrowserId(input.fbp),
            fbc: validMetaBrowserId(input.fbc),
            userAgent,
          },
        },
      ],
      skipDuplicates: true,
    });
  } catch {
    // Medição não pode derrubar a contratação.
  }
}

interface StoredAttribution {
  fbp: string | null;
  fbc: string | null;
  userAgent: string | null;
}

function readAttribution(raw: unknown): StoredAttribution | null {
  if (typeof raw !== "object" || raw === null) return null;
  const fields = raw as Record<string, unknown>;
  if (fields.marketingConsent !== true) return null;
  const text = (value: unknown) =>
    typeof value === "string" && value ? value : null;
  return {
    fbp: validMetaBrowserId(text(fields.fbp)),
    fbc: validMetaBrowserId(text(fields.fbc)),
    userAgent: text(fields.userAgent),
  };
}

/** Envia o Subscribe da primeira cobrança paga da assinatura, uma vez só. */
export async function sendSaasSubscribe(
  db: Db,
  subscriptionId: string,
  now: Date = new Date(),
): Promise<SaasSubscribeOutcome> {
  const subscription = await db.saasSubscription.findUnique({
    where: { id: subscriptionId },
    select: { id: true, product: { select: { key: true } } },
  });
  if (
    !subscription ||
    !SAAS_SUBSCRIBE_PRODUCTS.includes(subscription.product.key)
  ) {
    return "not_eligible";
  }

  // A primeira cobrança liquidada da assinatura. Se ela foi estornada, ou se
  // a cobrança paga agora é uma renovação, não é início de assinatura.
  const first = await db.saasCharge.findFirst({
    where: { subscriptionId, status: { in: ["paid", "refunded"] } },
    orderBy: [{ periodStart: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      status: true,
      currency: true,
      amountCents: true,
      packageCode: true,
      billingCycle: true,
      paidAt: true,
    },
  });
  if (
    !first ||
    first.status !== "paid" ||
    first.currency.toUpperCase() !== "BRL" ||
    !Number.isInteger(first.amountCents) ||
    first.amountCents <= 0 ||
    !first.paidAt ||
    now.getTime() - first.paidAt.getTime() > META_EVENT_WINDOW_MS
  ) {
    return "not_eligible";
  }

  if (
    await db.saasBillingEvent.findUnique({
      where: { dedupKey: subscribeKey(subscriptionId) },
      select: { id: true },
    })
  ) {
    return "already_sent";
  }

  const stored = await db.saasBillingEvent.findUnique({
    where: { dedupKey: attributionKey(subscriptionId) },
    select: { safeFields: true },
  });
  const attribution = readAttribution(stored?.safeFields);
  if (!attribution) return "no_consent";

  // Sem token ou fora de produção, não gasta a reserva: quando o envio for
  // configurado, um pagamento ainda dentro da janela da Meta sai.
  if (!isMetaCapiStoredDispatchReady()) return "skipped";

  // Reserva antes de enviar: webhook e conciliação juntos, só um passa.
  const claimed = await db.saasBillingEvent.createMany({
    data: [
      {
        subscriptionId,
        chargeId: first.id,
        source: "job",
        dedupKey: subscribeKey(subscriptionId),
        type: "meta_subscribe",
        safeFields: { eventId: saasSubscribeEventId(first.id) },
      },
    ],
    skipDuplicates: true,
  });
  if (claimed.count === 0) return "already_sent";

  const productKey = subscription.product.key;
  const dispatch = await sendMetaCapiStoredEvent(
    {
      eventId: saasSubscribeEventId(first.id),
      eventName: "Subscribe",
      eventSourceUrl: `https://leadforgedigital.com.br${SOURCE_PATH[productKey]}`,
      fallbackPath: SOURCE_PATH[productKey],
      fbp: attribution.fbp,
      fbc: attribution.fbc,
      clientUserAgent: attribution.userAgent,
      eventTime: Math.floor(first.paidAt.getTime() / 1000),
      customData: saasSubscribeCustomData({
        productKey,
        packageCode: first.packageCode,
        billingCycle: first.billingCycle,
        amountCents: first.amountCents,
      }),
    },
    true,
  );

  // O livro não aceita UPDATE: o desfecho vai numa segunda linha, sem token
  // nem resposta crua da Meta.
  await db.saasBillingEvent.createMany({
    data: [
      {
        subscriptionId,
        chargeId: first.id,
        source: "job",
        dedupKey: resultKey(subscriptionId),
        type: "meta_subscribe_result",
        safeFields: {
          status: dispatch.status,
          ...(dispatch.error?.code !== undefined
            ? { errorCode: dispatch.error.code }
            : {}),
        },
      },
    ],
    skipDuplicates: true,
  });
  return dispatch.status;
}

/** Dispara sem esperar, depois do commit do pagamento. Nunca lança. */
export function notifySubscribeAfterSettlement(
  db: Db,
  subscriptionId: string,
): void {
  void sendSaasSubscribe(db, subscriptionId).catch(() => {
    console.error("[Meta CAPI] Subscribe da assinatura SaaS não processado.");
  });
}
