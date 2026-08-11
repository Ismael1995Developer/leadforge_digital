/**
 * Envio de eventos de conversão para a Meta Conversions API (CAPI) —
 * server-side, complementa o Meta Pixel client-side (ver MetaPixel.tsx).
 * Server-only: não entra no barrel `index.ts` (usado por client components).
 *
 * Nunca lança: falha de tracking não pode derrubar o fluxo principal do
 * usuário (cadastro de lead, envio de e-mail) — mesma filosofia já usada em
 * `triggerAutomationsByType` (src/lib/automacoes/repository.ts).
 */
import type { NextRequest } from "next/server";
import { sanitizeMetaResponse } from "@/lib/social-publications/sanitize-meta-response";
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

export type MetaCapiEventName = "Lead" | "Contact" | "Schedule";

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
  customData?: Record<string, unknown>;
}

let warnedNotConfigured = false;

function clientIpFromRequest(req: NextRequest): string | null {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0]?.trim() || null;
  return req.headers.get("x-real-ip");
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
  if (!isMetaServerTrackingAllowed(req.url)) {
    console.info("[Meta CAPI] Evento ignorado fora dos domínios de produção.", {
      eventName: input.eventName,
    });
    return;
  }

  const token = process.env.META_CAPI_ACCESS_TOKEN;
  if (!token) {
    if (!warnedNotConfigured) {
      warnedNotConfigured = true;
      console.warn(
        "[Meta CAPI] META_CAPI_ACCESS_TOKEN não configurado — eventos de servidor desativados.",
      );
    }
    return;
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

    const ip = clientIpFromRequest(req);
    if (ip) userData.client_ip_address = ip;
    const userAgent = req.headers.get("user-agent");
    if (userAgent) userData.client_user_agent = userAgent;
    const fbp = req.cookies.get("_fbp")?.value;
    if (fbp) userData.fbp = fbp;
    const cookieFbc = req.cookies.get("_fbc")?.value;
    if (cookieFbc) {
      userData.fbc = cookieFbc;
    } else {
      const referer = canonicalMetaSourceUrl(
        req.headers.get("referer"),
        input.fallbackPath,
      );
      const fbclid = new URL(referer).searchParams.get("fbclid");
      if (fbclid) userData.fbc = `fb.1.${Date.now()}.${fbclid}`;
    }

    const payload = {
      data: [
        {
          event_name: input.eventName,
          event_time: Math.floor(Date.now() / 1000),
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
      return;
    }
    const url = `https://graph.facebook.com/${version}/${META_PIXEL_ID}/events?access_token=${encodeURIComponent(token)}`;

    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const body = await res.json().catch(() => undefined);
      console.error(
        "[Meta CAPI] Meta respondeu com erro:",
        res.status,
        sanitizeMetaResponse(body),
      );
    } else {
      console.info("[Meta CAPI] Evento enviado.", {
        eventName: input.eventName,
      });
    }
  } catch (err) {
    console.error("[Meta CAPI] Evento não enviado.", {
      eventName: input.eventName,
      reason: err instanceof Error ? err.name : "unknown",
    });
  }
}
