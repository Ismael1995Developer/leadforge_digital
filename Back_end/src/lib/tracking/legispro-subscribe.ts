/**
 * Subscribe do LegisPro, só no servidor, depois que a cobrança está paga.
 *
 * O navegador dispara o mesmo evento com o mesmo `event_id`
 * (`subscribe:` + id da cobrança) para a Meta deduplicar Pixel e API.
 * O valor sai da cobrança paga, em reais. Sem preço maior que zero, não envia.
 * Não vai e-mail, telefone nem nome.
 * Sem `LEGISPRO_META_CAPI_TOKEN`, não envia e não falha.
 */

import { isMetaServerTrackingAllowed } from "./metaEnvironment";
import {
  LEGISPRO_FUNNEL_PIXEL_ID,
  readLegisproAttribution,
} from "./legispro-registration";

export function legisproSubscribeEventId(chargeId: string): string {
  return `subscribe:${chargeId}`;
}

export function buildLegisproSubscribeBody(input: {
  chargeId: string;
  amountCents: number;
  packageCode: string;
  billingCycle: string;
  fbp: string | null;
  fbc: string | null;
  clientIp: string | null;
  userAgent: string | null;
  eventTime: number;
}): { data: Array<Record<string, unknown>> } | null {
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0)
    return null;
  const userData: Record<string, string> = {};
  if (input.clientIp) userData.client_ip_address = input.clientIp;
  if (input.userAgent) userData.client_user_agent = input.userAgent;
  if (input.fbp) userData.fbp = input.fbp;
  if (input.fbc) userData.fbc = input.fbc;
  return {
    data: [
      {
        event_name: "Subscribe",
        event_time: input.eventTime,
        event_id: legisproSubscribeEventId(input.chargeId),
        action_source: "website",
        event_source_url:
          "https://leadforgedigital.com.br/checkout?produto=erp_juridico",
        user_data: userData,
        custom_data: {
          value: input.amountCents / 100,
          currency: "BRL",
          content_name: input.packageCode,
          content_ids: [
            `erp_juridico:${input.packageCode}:${input.billingCycle}`,
          ],
          content_type: "product",
        },
      },
    ],
  };
}

export async function sendLegisproSubscribe(input: {
  requestUrl: string;
  marketingConsent: boolean;
  chargeId: string;
  amountCents: number;
  packageCode: string;
  billingCycle: string;
  fbp: string | null;
  fbc: string | null;
  clientIp: string | null;
  userAgent: string | null;
}): Promise<"sent" | "skipped"> {
  if (!input.marketingConsent) return "skipped";
  if (!isMetaServerTrackingAllowed(input.requestUrl)) return "skipped";
  const token = process.env.LEGISPRO_META_CAPI_TOKEN?.trim();
  if (!token) return "skipped";
  const version = process.env.META_CAPI_API_VERSION?.trim() || "v21.0";
  if (!/^v\d+\.0$/.test(version)) return "skipped";
  const body = buildLegisproSubscribeBody({
    ...input,
    eventTime: Math.floor(Date.now() / 1000),
  });
  if (!body) return "skipped";
  try {
    const response = await fetch(
      `https://graph.facebook.com/${version}/${LEGISPRO_FUNNEL_PIXEL_ID}/events?access_token=${encodeURIComponent(token)}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      },
    );
    return response.ok ? "sent" : "skipped";
  } catch {
    return "skipped";
  }
}

export { readLegisproAttribution };
