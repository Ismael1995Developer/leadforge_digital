import Script from "next/script";
import { META_PIXEL_ID } from "./config";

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
 * NÃO consulta o consentimento de cookies: decisão explícita do dono do site,
 * mesmo comportamento que o GoogleAnalytics já tinha. Se um dia o banner de
 * consentimento passar a ser exibido de fato (hoje ele só existe em
 * `src/app/_dev/`, fora do build), este é o ponto onde o gate entraria.
 */
export function MetaPixel() {
  // Não renderiza sem ID configurado — evita chamar a Meta com "undefined".
  if (!META_PIXEL_ID) {
    return null;
  }

  return (
    <>
      <Script
        id="meta-pixel"
        strategy="lazyOnload"
        dangerouslySetInnerHTML={{
          __html: `
            !function(f,b,e,v,n,t,s)
            {if(f.fbq)return;n=f.fbq=function(){n.callMethod?
            n.callMethod.apply(n,arguments):n.queue.push(arguments)};
            if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
            n.queue=[];t=b.createElement(e);t.async=!0;
            t.src=v;s=b.getElementsByTagName(e)[0];
            s.parentNode.insertBefore(t,s)}(window, document,'script',
            'https://connect.facebook.net/en_US/fbevents.js');
            fbq('init', '${META_PIXEL_ID}');
            fbq('track', 'PageView');
          `,
        }}
      />
      {/* Fallback para quem navega sem JS. `next/image` não serve aqui: é um
          beacon 1x1 da Meta, não uma imagem a otimizar. */}
      <noscript>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          height="1"
          width="1"
          style={{ display: "none" }}
          alt=""
          src={`https://www.facebook.com/tr?id=${META_PIXEL_ID}&ev=PageView&noscript=1`}
        />
      </noscript>
    </>
  );
}
