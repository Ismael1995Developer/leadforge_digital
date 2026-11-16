/**
 * Eventos do Google Analytics 4 no navegador (Feature-034.4).
 *
 * O `gtag` é carregado por `WebSite/src/components/tracking/GoogleAnalytics.tsx`
 * só com consentimento da categoria Análise. Sem um evento de lead, o GA4
 * mostrava "Eventos principais = 0" em todas as origens e não dava para saber
 * se o orgânico gerava contato. `generate_lead` é o evento recomendado pelo
 * Google para isso; marcá-lo como evento principal é feito no painel do GA4.
 *
 * Mesmo molde do `trackFbqEvent`: confere o consentimento a cada chamada,
 * nunca lança e nunca recebe dado pessoal (nome, e-mail, telefone).
 */

import { hasLiveAnalyticsConsent } from "./cookieConsent";

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
  }
}

/** Parâmetros sem dado pessoal: origem do formulário, serviço, página. */
export type GaEventParams = Record<string, string | number | undefined>;

export function trackGaEvent(
  eventName: string,
  params: GaEventParams = {},
  consentido: () => boolean = hasLiveAnalyticsConsent,
): void {
  if (typeof window === "undefined" || typeof window.gtag !== "function") {
    return;
  }
  if (!consentido()) return;
  try {
    window.gtag("event", eventName, params);
  } catch (error) {
    console.warn("[GA4] Evento não enviado.", {
      eventName,
      reason: error instanceof Error ? error.name : "unknown",
    });
  }
}

/** Lead enviado com sucesso por um formulário do site. */
export function trackGaLead(
  origem: string,
  extra: GaEventParams = {},
  consentido?: () => boolean,
): void {
  trackGaEvent(
    "generate_lead",
    {
      lead_source: origem,
      page_path:
        typeof window === "undefined" ? undefined : window.location.pathname,
      ...extra,
    },
    consentido,
  );
}
