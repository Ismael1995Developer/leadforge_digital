/**
 * Envio de eventos de conversão para a Meta Conversions API (CAPI) —
 * server-side, complementa o Meta Pixel client-side (ver MetaPixel.tsx).
 * Server-only: não entra no barrel `index.ts` (usado por client components).
 *
 * Nunca lança: falha de tracking não pode derrubar o fluxo principal do
 * usuário (cadastro de lead, envio de e-mail) — mesma filosofia já usada em
 * `triggerAutomationsByType` (Back_end/src/lib/automacoes/repository.ts).
 */
import type { NextRequest } from "next/server";
import { sanitizeMetaResponse } from "@backend/lib/social-publications/sanitize-meta-response";
import { META_PIXEL_ID } from "./config";
import {
  canonicalMetaSourceUrl,
  isMetaServerTrackingAllowed,
} from "./metaEnvironment";
import {
  hashExternalIdForCapi,
  hashBrPhoneCandidatesForCapi,
  hashEmailForCapi,
  hashNameForCapi,
} from "./metaCapiHash";
import { hasMarketingConsentFromRequest } from "@backend/lib/tracking/cookieConsent";
import { resolveClientIp } from "@backend/lib/security/client-ip";

export type MetaCapiEventName =
  | "Lead"
  | "Contact"
  | "Schedule"
  | "InitiateCheckout"
  | "StartTrial"
  | "Purchase"
  | "Subscribe";

export type MetaCapiSendResult = "sent" | "skipped" | "failed";

/** Só os campos não sensíveis do erro da Graph API — nunca token/segredo. */
export interface MetaCapiErrorDetail {
  code?: number;
  subcode?: number;
  message?: string;
  fbtraceId?: string;
}

export interface MetaCapiDispatchResult {
  status: MetaCapiSendResult;
  /** Presente só quando status === "failed". */
  error?: MetaCapiErrorDetail;
}

export interface CapiEventInput {
  /** Mesmo id usado no `fbq('track', ..., {eventID})` do cliente — permite a
   *  Meta deduplicar o evento do Pixel com o da CAPI. */
  eventId: string;
  eventName: MetaCapiEventName;
  eventSourceUrl: string;
  fallbackPath?: string;
  email?: string | null;
  phone?: string | null;
  fullName?: string | null;
  /** Atribuição capturada no primeiro acesso e persistida no CRM. */
  fbc?: string | null;
  fbp?: string | null;
  clientIpAddress?: string | null;
  clientUserAgent?: string | null;
  /** Unix timestamp em segundos; omisso usa o instante do envio. */
  eventTime?: number;
  customData?: Record<string, unknown>;
}

interface CapiRequestContext {
  requestUrl: string;
  referer?: string | null;
  ip?: string | null;
  userAgent?: string | null;
  fbc?: string | null;
  fbp?: string | null;
  /** Decisão real lida da requisição ou persistida com o lead original. */
  marketingConsent: boolean;
}

let warnedNotConfigured = false;

/** IP pelo contrato do proxy (SEC-009); o 1º valor do XFF é do cliente. */
function clientIpFromRequest(req: NextRequest): string | null {
  return resolveClientIp(req.headers);
}

function requestContext(req: NextRequest): CapiRequestContext {
  return {
    requestUrl: req.url,
    referer: req.headers.get("referer"),
    ip: clientIpFromRequest(req),
    userAgent: req.headers.get("user-agent"),
    fbc: req.cookies.get("_fbc")?.value,
    fbp: req.cookies.get("_fbp")?.value,
    marketingConsent: hasMarketingConsentFromRequest(req),
  };
}

/** `_fbp`/`_fbc` no formato da Meta; qualquer outra coisa vira `null`. */
export function validMetaBrowserId(
  value: string | null | undefined,
): string | null {
  const normalized = value?.trim();
  return normalized && /^fb\.\d+\.\d+\.[A-Za-z0-9._-]+$/.test(normalized)
    ? normalized
    : null;
}

export async function sendMetaCapiLeadEvent(
  req: NextRequest,
  input: Omit<CapiEventInput, "eventName">,
): Promise<void> {
  return sendMetaCapiEvent(req, { ...input, eventName: "Lead" });
}

export async function sendMetaCapiEvent(
  req: NextRequest,
  input: CapiEventInput,
): Promise<void> {
  await dispatchMetaCapiEvent(requestContext(req), input);
}

const STORED_EVENT_REQUEST_URL =
  "https://leadforgedigital.com.br/api/painel/crm/meta-conversion";

/**
 * `true` quando um evento guardado sairia de fato: produção, token e versão
 * configurados. Não lê nem devolve o token. Quem reserva uma chave única antes
 * de enviar consulta isto primeiro, para não gastar a reserva num "skipped".
 */
export function isMetaCapiStoredDispatchReady(): boolean {
  return (
    isMetaServerTrackingAllowed(STORED_EVENT_REQUEST_URL) &&
    Boolean(process.env.META_CAPI_ACCESS_TOKEN) &&
    Boolean(process.env.META_CAPI_API_VERSION?.trim())
  );
}

/**
 * Envia um evento posterior usando a atribuição salva no CRM, sem reutilizar
 * cookies/IP do usuário autenticado que moveu o card no Kanban. Ao contrário
 * de `sendMetaCapiEvent`/`sendMetaCapiLeadEvent`, devolve o detalhe do erro
 * (código/subcódigo/fbtrace_id, nunca token) — usado por `crmPurchase.ts`
 * para persistir uma falha acionável em vez de só logar no console.
 */
export async function sendMetaCapiStoredEvent(
  input: CapiEventInput,
  marketingConsent: boolean,
): Promise<MetaCapiDispatchResult> {
  return dispatchMetaCapiEvent(
    {
      requestUrl: STORED_EVENT_REQUEST_URL,
      referer: input.eventSourceUrl,
      marketingConsent,
    },
    input,
  );
}

/**
 * Versão mínima da Graph API que ainda garantimos suportar — só um piso de
 * sanidade (loga um aviso, nunca bloqueia o envio nem troca a versão
 * sozinho): versões da Graph API costumam ficar disponíveis por ~2 anos após
 * o lançamento, então uma versão abaixo deste piso already teria saído de
 * suporte pela Meta há tempo. Ajustar aqui é uma decisão humana deliberada,
 * nunca automática.
 */
const MIN_SUPPORTED_GRAPH_API_MAJOR = 18;

function validateGraphApiVersion(version: string): void {
  const match = /^v(\d+)\.0$/.exec(version.trim());
  if (!match) {
    console.warn(
      '[Meta CAPI] META_CAPI_API_VERSION em formato inesperado (esperado ex.: "v21.0").',
      { version },
    );
    return;
  }
  const major = Number(match[1]);
  if (major < MIN_SUPPORTED_GRAPH_API_MAJOR) {
    console.warn(
      "[Meta CAPI] META_CAPI_API_VERSION provavelmente fora de suporte pela Meta — confirme antes de depender dela.",
      { version, minSupportedMajor: MIN_SUPPORTED_GRAPH_API_MAJOR },
    );
  }
}

async function dispatchMetaCapiEvent(
  context: CapiRequestContext,
  input: CapiEventInput,
): Promise<MetaCapiDispatchResult> {
  if (!isMetaServerTrackingAllowed(context.requestUrl)) {
    console.info("[Meta CAPI] Evento ignorado fora dos domínios de produção.", {
      eventName: input.eventName,
    });
    return { status: "skipped" };
  }

  // `false` cobre tanto "recusou" quanto "ainda não decidiu". Eventos
  // posteriores, como Purchase no CRM, recebem a decisão persistida com o
  // lead original e passam pelo mesmo gate.
  if (!context.marketingConsent) {
    console.info(
      "[Meta CAPI] Evento ignorado — sem consentimento de cookies de Marketing.",
      { eventName: input.eventName },
    );
    return { status: "skipped" };
  }

  const token = process.env.META_CAPI_ACCESS_TOKEN;
  if (!token) {
    if (!warnedNotConfigured) {
      warnedNotConfigured = true;
      console.warn(
        "[Meta CAPI] META_CAPI_ACCESS_TOKEN não configurado — eventos de servidor desativados.",
      );
    }
    return { status: "skipped" };
  }

  try {
    const userData: Record<string, unknown> = {};

    const emHash = hashEmailForCapi(input.email);
    if (emHash) userData.em = [emHash];

    const phHashes = hashBrPhoneCandidatesForCapi(input.phone);
    if (phHashes.length > 0) userData.ph = phHashes;

    const { fn, ln } = hashNameForCapi(input.fullName);
    if (fn) userData.fn = [fn];
    if (ln) userData.ln = [ln];

    const externalId = hashExternalIdForCapi(input);
    if (externalId) userData.external_id = [externalId];

    const ip = input.clientIpAddress ?? context.ip;
    if (ip) userData.client_ip_address = ip;
    const userAgent = input.clientUserAgent ?? context.userAgent;
    if (userAgent) userData.client_user_agent = userAgent;
    const fbp = validMetaBrowserId(input.fbp ?? context.fbp);
    if (fbp) userData.fbp = fbp;
    const cookieFbc = validMetaBrowserId(input.fbc ?? context.fbc);
    if (cookieFbc) {
      userData.fbc = cookieFbc;
    } else {
      const referer = canonicalMetaSourceUrl(
        context.referer,
        input.fallbackPath,
      );
      const fbclid = new URL(referer).searchParams.get("fbclid");
      if (fbclid) userData.fbc = `fb.1.${Date.now()}.${fbclid}`;
    }

    const payload = {
      data: [
        {
          event_name: input.eventName,
          event_time: input.eventTime ?? Math.floor(Date.now() / 1000),
          event_id: input.eventId,
          action_source: "website",
          event_source_url: canonicalMetaSourceUrl(
            input.eventSourceUrl,
            input.fallbackPath,
          ),
          user_data: userData,
          ...(input.customData ? { custom_data: input.customData } : {}),
        },
      ],
      ...(process.env.META_CAPI_TEST_EVENT_CODE
        ? { test_event_code: process.env.META_CAPI_TEST_EVENT_CODE }
        : {}),
    };

    const version = process.env.META_CAPI_API_VERSION?.trim();
    if (!version) {
      console.warn(
        "[Meta CAPI] META_CAPI_API_VERSION não configurada — evento ignorado.",
      );
      return { status: "skipped" };
    }
    validateGraphApiVersion(version);
    const url = `https://graph.facebook.com/${version}/${META_PIXEL_ID}/events?access_token=${encodeURIComponent(token)}`;

    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      // Feature-045.9: evento de conversão é acessório; não segura a ação.
      signal: AbortSignal.timeout(10_000),
    });

    if (!res.ok) {
      const body = await res.json().catch(() => undefined);
      const sanitized = sanitizeMetaResponse(body) as {
        error?: {
          message?: string;
          code?: number;
          error_subcode?: number;
          fbtrace_id?: string;
        };
      };
      console.error(
        "[Meta CAPI] Meta respondeu com erro:",
        res.status,
        sanitized,
      );
      return {
        status: "failed",
        error: {
          code: sanitized?.error?.code,
          subcode: sanitized?.error?.error_subcode,
          message: sanitized?.error?.message,
          fbtraceId: sanitized?.error?.fbtrace_id,
        },
      };
    } else {
      console.info("[Meta CAPI] Evento enviado.", {
        eventName: input.eventName,
      });
      return { status: "sent" };
    }
  } catch (err) {
    console.error("[Meta CAPI] Evento não enviado.", {
      eventName: input.eventName,
      reason: err instanceof Error ? err.name : "unknown",
    });
    return {
      status: "failed",
      error: { message: err instanceof Error ? err.name : "unknown" },
    };
  }
}
