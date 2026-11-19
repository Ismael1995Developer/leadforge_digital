"use client";

import { useReportWebVitals } from "next/web-vitals";
import { webVitalEvent, type WebVitalEvent } from "./web-vitals";

type UmamiWindow = Window & {
  umami?: { track: (name: string, data: Record<string, unknown>) => void };
};

function send(event: WebVitalEvent, retry = true) {
  const umami = (window as UmamiWindow).umami;
  if (umami) {
    umami.track(event.name, event.data);
    return;
  }
  // O Umami carrega depois da interação (afterInteractive): uma nova
  // tentativa curta; sem Umami (bloqueador, sem ID), a métrica se perde.
  if (retry) setTimeout(() => send(event, false), 3_000);
}

/**
 * Web Vitals reais (LCP, INP, CLS) do site público para o Umami — Feature-045.14.
 * Nativo do Next (`useReportWebVitals`), sem dependência nova. Montado dentro
 * de `<PublicOnly>`: o painel não é medido aqui. O `before-send` do Umami
 * continua barrando os caminhos privados.
 */
export function WebVitalsReporter() {
  useReportWebVitals((metric) => {
    const connection = (
      navigator as Navigator & { connection?: { effectiveType?: string } }
    ).connection;
    const event = webVitalEvent(
      metric,
      window.location.pathname,
      connection?.effectiveType,
    );
    if (event) send(event);
  });
  return null;
}
