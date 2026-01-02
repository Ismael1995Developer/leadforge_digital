import Script from "next/script";
import { GA_TRACKING_ID } from "@/lib/tracking/config";

/**
 * Google Analytics Component
 * 
 * Carrega o Google Analytics usando gtag.js de forma otimizada.
 * O componente @next/third-parties/google é equivalente, mas implementamos
 * manualmente para maior controle.
 */
export function GoogleAnalytics() {
  // Não renderiza se não houver ID configurado
  if (!GA_TRACKING_ID || GA_TRACKING_ID === "G-XXXXXXXXXX") {
    return null;
  }

  return (
    <>
      <Script
        strategy="afterInteractive"
        src={`https://www.googletagmanager.com/gtag/js?id=${GA_TRACKING_ID}`}
      />
      <Script
        id="google-analytics"
        strategy="afterInteractive"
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

