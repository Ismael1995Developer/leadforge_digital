/**
 * Boot do Pixel institucional (1558366032601563).
 *
 * `trackSingle` aponta só para este id. Um `fbq('track')` genérico, depois
 * que o checkout inicia o pixel do LegisPro, cairia também no dataset
 * 1484249093573500.
 */

export function buildInstitutionalPixelScript(pixelId: string): string {
  if (!/^\d{5,20}$/.test(pixelId)) {
    throw new Error("Pixel ID inválido");
  }
  return `if(!window.__lfMetaBooted){window.__lfMetaBooted=true;if(['leadforgedigital.com.br','www.leadforgedigital.com.br'].includes(window.location.hostname)){!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init','${pixelId}');fbq('trackSingle','${pixelId}','PageView');}}`;
}
