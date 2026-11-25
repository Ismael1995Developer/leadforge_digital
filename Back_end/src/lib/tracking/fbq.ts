/**
 * Helper client-side tipado para o `fbq` do Meta Pixel (carregado por
 * MetaPixel.tsx via script inline — não existe pacote/tipo oficial para ele).
 */

type Fbq = {
  (command: "init", pixelId: string): void;
  (command: "consent", action: "grant" | "revoke"): void;
  (
    command: "track",
    eventName: string,
    params?: Record<string, unknown>,
    options?: { eventID?: string },
  ): void;
  (
    command: "trackSingle",
    pixelId: string,
    eventName: string,
    params?: Record<string, unknown>,
    options?: { eventID?: string },
  ): void;
};

import { META_PIXEL_ID } from "./config";
import { isMetaBrowserTrackingAllowed } from "./metaEnvironment";
import { hasLiveMarketingConsent } from "@backend/lib/tracking/cookieConsent";

declare global {
  interface Window {
    fbq?: Fbq;
  }
}

/**
 * Dispara um evento do Pixel com `eventID` para deduplicar com o evento
 * equivalente enviado pela Meta Conversions API (ver Back_end/src/lib/tracking/metaCapi.ts).
 * Nunca lança — falha de tracking não pode quebrar o fluxo de sucesso do usuário.
 *
 * Confere o consentimento de Marketing a cada chamada (não só na carga do
 * script, ver MetaPixel.tsx): se o visitante revogar no meio da mesma sessão,
 * o `window.fbq` já carregado continua existindo, mas paramos de chamá-lo.
 */
export function trackFbqEvent(
  eventName: string,
  params?: Record<string, unknown>,
  eventId?: string,
): void {
  if (
    !isMetaBrowserTrackingAllowed() ||
    !hasLiveMarketingConsent() ||
    typeof window.fbq !== "function"
  ) {
    return;
  }
  try {
    window.fbq(
      "trackSingle",
      META_PIXEL_ID,
      eventName,
      params ?? {},
      eventId ? { eventID: eventId } : undefined,
    );
  } catch (error) {
    console.warn("[Meta Pixel] Evento não enviado.", {
      eventName,
      reason: error instanceof Error ? error.name : "unknown",
    });
  }
}

/**
 * CTA de conversa (clique intencional em WhatsApp). Gera o `event_id` uma
 * única vez aqui e usa o mesmo valor no Pixel (`trackFbqEvent`) e na CAPI
 * (`/api/public/track/contact`, ver Back_end/src/lib/tracking/metaCapi.ts) — sem isso
 * a Meta via o Contact do navegador e o do servidor como dois eventos
 * diferentes e não deduplicava.
 */
export function trackMetaContact(params: {
  content_name: "whatsapp";
  source: string;
}): void {
  if (!isMetaBrowserTrackingAllowed() || !hasLiveMarketingConsent()) return;

  const eventId = crypto.randomUUID();
  trackFbqEvent("Contact", params, eventId);
  sendMetaContactCapiBeacon(eventId, params.source);
}

/** Fire-and-forget: nunca bloqueia nem lança — o clique no CTA de WhatsApp
 *  não pode esperar por isso. `keepalive` garante o envio mesmo quando a aba
 *  perde o foco logo em seguida (ex.: wa.me abrindo em nova aba). */
function sendMetaContactCapiBeacon(eventId: string, source: string): void {
  try {
    fetch("/api/public/track/contact", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      keepalive: true,
      body: JSON.stringify({
        eventId,
        source,
        pageUrl: window.location.href,
      }),
    }).catch(() => undefined);
  } catch {
    // Nunca lança — ver comentário da função.
  }
}
