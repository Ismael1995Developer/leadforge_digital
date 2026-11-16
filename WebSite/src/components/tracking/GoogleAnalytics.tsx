"use client";

import Script from "next/script";
import { useEffect, useState } from "react";
import { CONTATO_VENDAS } from "@backend/lib/site";
import { GA_TRACKING_ID } from "@backend/lib/tracking/config";
import { instalarRastreioWhatsapp } from "@backend/lib/tracking/ga";
import {
  COOKIE_CONSENT_CHANGE_EVENT,
  hasLiveAnalyticsConsent,
} from "@backend/lib/tracking/cookieConsent";

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
  }
}

/**
 * Google Analytics Component
 *
 * Carrega o Google Analytics usando gtag.js de forma otimizada.
 * O componente @next/third-parties/google é equivalente, mas implementamos
 * manualmente para maior controle.
 *
 * `lazyOnload` (e não `afterInteractive`): o gtag.js tem ~164 kB — sozinho,
 * maior que todo o JS da aplicação. Carregado logo após a hidratação, ele
 * disputava banda e CPU justamente na janela que define o LCP no celular.
 * Com lazyOnload o script só entra depois do load da página, fora do caminho
 * crítico. O rastreamento segue idêntico: o gtag('config') continua disparando
 * o pageview, só que alguns instantes mais tarde.
 *
 * Só injeta o script com consentimento da categoria Análise (ver
 * `WebSite/src/features/cookies`) — mesmo padrão de gate ao vivo do MetaPixel.tsx.
 */
export function GoogleAnalytics() {
  const [analyticsAllowed, setAnalyticsAllowed] = useState(false);

  useEffect(() => {
    const sync = () => {
      const allowed = hasLiveAnalyticsConsent();
      setAnalyticsAllowed(allowed);
      window.gtag?.("consent", "update", {
        analytics_storage: allowed ? "granted" : "denied",
      });
    };
    sync();
    window.addEventListener(COOKIE_CONSENT_CHANGE_EVENT, sync);
    return () => window.removeEventListener(COOKIE_CONSENT_CHANGE_EVENT, sync);
  }, []);

  // Feature-034.5: clique em WhatsApp da empresa vira `generate_lead`. Um
  // ouvinte só, no documento, para todos os links (o evento confere o
  // consentimento de Análise e a existência do gtag a cada clique).
  useEffect(() => instalarRastreioWhatsapp(CONTATO_VENDAS.whatsapp), []);

  // Não renderiza se não houver ID configurado nem sem consentimento.
  if (
    !GA_TRACKING_ID ||
    GA_TRACKING_ID === "G-XXXXXXXXXX" ||
    !analyticsAllowed
  ) {
    return null;
  }

  return (
    <>
      <Script
        strategy="lazyOnload"
        src={`https://www.googletagmanager.com/gtag/js?id=${GA_TRACKING_ID}`}
      />
      <Script
        id="google-analytics"
        strategy="lazyOnload"
        dangerouslySetInnerHTML={{
          __html: `
            window.dataLayer = window.dataLayer || [];
            function gtag(){dataLayer.push(arguments);}
            gtag('js', new Date());
            gtag('config', '${GA_TRACKING_ID}');
          `,
        }}
      />
    </>
  );
}
