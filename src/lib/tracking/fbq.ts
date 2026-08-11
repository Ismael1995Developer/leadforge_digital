/**
 * Helper client-side tipado para o `fbq` do Meta Pixel (carregado por
 * MetaPixel.tsx via script inline — não existe pacote/tipo oficial para ele).
 */

type Fbq = {
  (command: "init", pixelId: string): void;
  (
    command: "track",
    eventName: string,
    params?: Record<string, unknown>,
    options?: { eventID?: string },
  ): void;
};

import { isMetaBrowserTrackingAllowed } from "./metaEnvironment";

declare global {
  interface Window {
    fbq?: Fbq;
  }
}

/**
 * Dispara um evento do Pixel com `eventID` para deduplicar com o evento
 * equivalente enviado pela Meta Conversions API (ver src/lib/tracking/metaCapi.ts).
 * Nunca lança — falha de tracking não pode quebrar o fluxo de sucesso do usuário.
 */
export function trackFbqEvent(
  eventName: string,
  params?: Record<string, unknown>,
  eventId?: string,
): void {
  if (!isMetaBrowserTrackingAllowed() || typeof window.fbq !== "function") {
    return;
  }
  try {
    window.fbq(
      "track",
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

export function trackMetaContact(params: {
  content_name: "whatsapp";
  source: string;
}): void {
  trackFbqEvent("Contact", params);
}
