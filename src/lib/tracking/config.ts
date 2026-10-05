/**
 * Configurações de Tracking e Analytics
 *
 * Configure as variáveis de ambiente no arquivo .env.local:
 * - NEXT_PUBLIC_GA_ID: Google Analytics ID (ex: G-XXXXXXXXXX)
 * - NEXT_PUBLIC_META_PIXEL_ID: ID do Meta Pixel (Facebook/Instagram Ads)
 * - NEXT_PUBLIC_UMAMI_WEBSITE_ID: ID público do site no Umami
 * - NEXT_PUBLIC_GOOGLE_SEARCH_CONSOLE: Código de verificação do Google Search Console
 * - NEXT_PUBLIC_BING_VERIFICATION: Código de verificação do Bing
 * - NEXT_PUBLIC_YANDEX_VERIFICATION: Código de verificação do Yandex
 * - NEXT_PUBLIC_FACEBOOK_VERIFICATION: Código de verificação do Facebook
 */

// Google Analytics (ID público; pode ser sobrescrito por NEXT_PUBLIC_GA_ID).
export const GA_TRACKING_ID = process.env.NEXT_PUBLIC_GA_ID || "G-QVT76XY8JX";

// Meta Pixel (ID público, aparece no HTML de qualquer jeito; sobrescrevível
// por NEXT_PUBLIC_META_PIXEL_ID para apontar staging a outro pixel).
export const META_PIXEL_ID =
  process.env.NEXT_PUBLIC_META_PIXEL_ID || "1558366032601563";

// Umami Cloud (ID público, presente no snippet de rastreamento). O fallback
// mantém o site oficial rastreado mesmo sem build-arg adicional no deploy.
export const UMAMI_WEBSITE_ID =
  process.env.NEXT_PUBLIC_UMAMI_WEBSITE_ID ||
  "2c05b0fa-99a4-45b5-8c51-2d4b8e0444b9";

// Google Search Console (alias para compatibilidade)
export const GOOGLE_SEARCH_CONSOLE_VERIFICATION =
  process.env.NEXT_PUBLIC_GOOGLE_SEARCH_CONSOLE || "";

// Verificações de propriedade do site (meta tags)
export const META_VERIFICATIONS = {
  google: process.env.NEXT_PUBLIC_GOOGLE_SEARCH_CONSOLE || "",
  // Código público do Bing Webmaster (aparece no HTML). Fallback mantém
  // leadforgedigital.com.br verificável sem build-arg no Hostinger;
  // NEXT_PUBLIC_BING_VERIFICATION ainda sobrescreve em staging.
  bing:
    process.env.NEXT_PUBLIC_BING_VERIFICATION ||
    "BF683DFFE6FBC46D904679C85BA255CA",
  yandex: process.env.NEXT_PUBLIC_YANDEX_VERIFICATION || "",
  facebook: process.env.NEXT_PUBLIC_FACEBOOK_VERIFICATION || "",
} as const;

// Helper para verificar se algum tracking está configurado
export const isTrackingConfigured = () => {
  return (
    (GA_TRACKING_ID && GA_TRACKING_ID !== "G-XXXXXXXXXX") ||
    Boolean(META_PIXEL_ID) ||
    Boolean(UMAMI_WEBSITE_ID) ||
    Object.values(META_VERIFICATIONS).some((v) => v !== "")
  );
};
