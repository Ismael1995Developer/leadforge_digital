import Script from "next/script";
import { UMAMI_WEBSITE_ID } from "@backend/lib/tracking/config";

const UMAMI_SCRIPT_URL = "https://cloud.umami.is/script.js";
const UMAMI_TRACKED_DOMAINS =
  "leadforgedigital.com.br,www.leadforgedigital.com.br";
const UMAMI_BLOCKED_PATH_PREFIXES = [
  "/api",
  "/dashboard",
  "/login",
  "/recuperar-senha",
  "/redefinir-senha",
  "/abrir-chamado",
  "/chamados",
  "/cobranca",
  "/contrato",
  "/pagamento",
  "/proposta",
  "/ferramentas/bio-instagram/resultado",
];

const UMAMI_BEFORE_SEND_SCRIPT = `
  window.leadForgeUmamiBeforeSend = function (_type, payload) {
    var rawUrl = payload && typeof payload.url === "string"
      ? payload.url
      : window.location.pathname;
    var pathname;

    try {
      pathname = new URL(rawUrl, window.location.origin).pathname;
    } catch (_error) {
      return false;
    }

    var blockedPrefixes = ${JSON.stringify(UMAMI_BLOCKED_PATH_PREFIXES)};
    var isBlocked = blockedPrefixes.some(function (prefix) {
      return pathname === prefix || pathname.indexOf(prefix + "/") === 0;
    });

    return isBlocked ? false : payload;
  };
`;

/**
 * Rastreamento cookieless do site institucional no Umami Cloud.
 *
 * `data-domains` impede que localhost e previews contaminem as métricas. O
 * hook `data-before-send` exclui painel, autenticação e links com tokens para
 * medir apenas o site institucional. Query strings também não são enviadas.
 */
export function UmamiAnalytics() {
  if (!UMAMI_WEBSITE_ID) return null;

  return (
    <>
      <script
        id="umami-before-send"
        dangerouslySetInnerHTML={{ __html: UMAMI_BEFORE_SEND_SCRIPT }}
      />
      <Script
        id="umami-analytics"
        strategy="afterInteractive"
        src={UMAMI_SCRIPT_URL}
        data-website-id={UMAMI_WEBSITE_ID}
        data-domains={UMAMI_TRACKED_DOMAINS}
        data-before-send="leadForgeUmamiBeforeSend"
        data-exclude-search="true"
      />
    </>
  );
}
