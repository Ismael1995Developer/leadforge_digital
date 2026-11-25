"use client";

import Script from "next/script";
import { Suspense, useEffect, useState } from "react";
import { META_PIXEL_ID } from "@backend/lib/tracking/config";
import { buildInstitutionalPixelScript } from "./institutional-pixel";
import { MetaPageView } from "./MetaPageView";
import {
  COOKIE_CONSENT_CHANGE_EVENT,
  hasLiveMarketingConsent,
} from "@backend/lib/tracking/cookieConsent";

/**
 * Meta Pixel (Facebook/Instagram Ads)
 *
 * Carrega o fbevents.js e dispara o PageView inicial. Os eventos de navegação
 * seguintes ficam por conta do próprio pixel + eventos manuais via `fbq`.
 *
 * `lazyOnload` pelo mesmo motivo do GoogleAnalytics (ver comentário de lá):
 * script de terceiro em rota crítica disputa banda e CPU na janela que define
 * o LCP no celular, e este projeto já tirou o GA dessa janela de propósito.
 * O PageView continua disparando, alguns instantes depois do load. Se a
 * atribuição de quem sai muito rápido virar problema, trocar para
 * `afterInteractive` é uma linha — ao custo de LCP.
 *
 * Consulta o consentimento de cookies (categoria Marketing, ver
 * `WebSite/src/features/cookies`): só injeta o script depois da decisão do
 * visitante, e reage ao vivo (evento `COOKIE_CONSENT_CHANGE_EVENT`) sem
 * precisar de reload quando o banner é aceito depois do primeiro paint.
 * Cliente-side de propósito — checar cookie no servidor forçaria o layout
 * inteiro a sair da geração estática.
 */
export function MetaPixel() {
  const [marketingAllowed, setMarketingAllowed] = useState(false);

  useEffect(() => {
    const sync = () => {
      const allowed = hasLiveMarketingConsent();
      setMarketingAllowed(allowed);
      if (typeof window.fbq === "function") {
        window.fbq("consent", allowed ? "grant" : "revoke");
      }
    };
    sync();
    window.addEventListener(COOKIE_CONSENT_CHANGE_EVENT, sync);
    return () => window.removeEventListener(COOKIE_CONSENT_CHANGE_EVENT, sync);
  }, []);

  // Não renderiza sem ID configurado (evita chamar a Meta com "undefined")
  // nem sem consentimento de Marketing.
  if (!META_PIXEL_ID || !marketingAllowed) {
    return null;
  }

  return (
    <>
      <Script
        id="meta-pixel"
        strategy="lazyOnload"
        dangerouslySetInnerHTML={{
          __html: buildInstitutionalPixelScript(META_PIXEL_ID),
        }}
      />
      <Suspense fallback={null}>
        <MetaPageView />
      </Suspense>
    </>
  );
}
