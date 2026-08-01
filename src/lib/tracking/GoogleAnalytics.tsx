import Script from "next/script";
import { GA_TRACKING_ID } from "./config";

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
 */
export function GoogleAnalytics() {
  // Não renderiza se não houver ID configurado
  if (!GA_TRACKING_ID || GA_TRACKING_ID === "G-XXXXXXXXXX") {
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
