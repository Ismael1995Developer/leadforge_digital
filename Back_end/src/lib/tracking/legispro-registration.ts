/**
 * CompleteRegistration do LegisPro, só no servidor.
 *
 * A resposta do cadastro continua igual para conta nova e conta existente.
 * O navegador não tem como saber qual foi, então o evento sai daqui, apenas
 * quando a conta do titular acabou de ser criada.
 *
 * O `event_id` é sha256 de `legispro:complete-registration:` + id do usuário.
 * Um pixel futuro no navegador usa a mesma conta para a Meta deduplicar.
 * Não vai e-mail, telefone, nome nem o hash desses dados.
 * Sem `LEGISPRO_META_CAPI_TOKEN`, não envia e não falha. Nada é escrito em log.
 */

import { createHash } from "crypto";
import { isMetaServerTrackingAllowed } from "./metaEnvironment";

export const LEGISPRO_FUNNEL_PIXEL_ID = "1484249093573500";
const FB_COOKIE = /^fb\.1\.\d{10,}\.[\w-]{1,180}$/;

export function legisproRegistrationEventId(userId: string): string {
  return createHash("sha256")
    .update(`legispro:complete-registration:${userId}`)
    .digest("hex");
}

export function readLegisproAttribution(raw: string | null | undefined): {
  fbp: string | null;
  fbc: string | null;
} {
  if (!raw) return { fbp: null, fbc: null };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return { fbp: null, fbc: null };
    }
    const record = parsed as Record<string, unknown>;
    const fbp = typeof record.fbp === "string" ? record.fbp : null;
    const fbc = typeof record.fbc === "string" ? record.fbc : null;
    return {
      fbp: fbp && FB_COOKIE.test(fbp) ? fbp : null,
      fbc: fbc && FB_COOKIE.test(fbc) ? fbc : null,
    };
  } catch {
    return { fbp: null, fbc: null };
  }
}

export function buildLegisproRegistrationBody(input: {
  userId: string;
  plan: { plano: string; ciclo: string } | null;
  fbp: string | null;
  fbc: string | null;
  clientIp: string | null;
  userAgent: string | null;
  eventTime: number;
}): {
  data: Array<Record<string, unknown>>;
} {
  const userData: Record<string, string> = {};
  if (input.clientIp) userData.client_ip_address = input.clientIp;
  if (input.userAgent) userData.client_user_agent = input.userAgent;
  if (input.fbp) userData.fbp = input.fbp;
  if (input.fbc) userData.fbc = input.fbc;
  const planId = input.plan
    ? `erp_juridico:${input.plan.plano}:${input.plan.ciclo}`
    : "erp_juridico";
  return {
    data: [
      {
        event_name: "CompleteRegistration",
        event_time: input.eventTime,
        event_id: legisproRegistrationEventId(input.userId),
        action_source: "website",
        event_source_url:
          "https://leadforgedigital.com.br/checkout?produto=erp_juridico",
        user_data: userData,
        custom_data: {
          content_name: input.plan?.plano ?? "erp_juridico",
          content_ids: [planId],
          content_type: "product",
        },
      },
    ],
  };
}

export async function sendLegisproCompleteRegistration(input: {
  requestUrl: string;
  marketingConsent: boolean;
  userId: string;
  plan: { plano: string; ciclo: string } | null;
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
  const body = buildLegisproRegistrationBody({
    ...input,
    eventTime: Math.floor(Date.now() / 1000),
  });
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
