/**
 * Configurações de Tracking e Analytics
 *
 * Configure as variáveis de ambiente no arquivo .env.local:
 * - NEXT_PUBLIC_GA_ID: Google Analytics ID (ex: G-XXXXXXXXXX)
 * - NEXT_PUBLIC_META_PIXEL_ID: ID do Meta Pixel (Facebook/Instagram Ads)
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

// Google Search Console (alias para compatibilidade)
export const GOOGLE_SEARCH_CONSOLE_VERIFICATION =
  process.env.NEXT_PUBLIC_GOOGLE_SEARCH_CONSOLE || "";

// Verificações de propriedade do site (meta tags)
export const META_VERIFICATIONS = {
  google: process.env.NEXT_PUBLIC_GOOGLE_SEARCH_CONSOLE || "",
  bing: process.env.NEXT_PUBLIC_BING_VERIFICATION || "",
  yandex: process.env.NEXT_PUBLIC_YANDEX_VERIFICATION || "",
  facebook: process.env.NEXT_PUBLIC_FACEBOOK_VERIFICATION || "",
} as const;

// Helper para verificar se algum tracking está configurado
export const isTrackingConfigured = () => {
  return (
    (GA_TRACKING_ID && GA_TRACKING_ID !== "G-XXXXXXXXXX") ||
    Boolean(META_PIXEL_ID) ||
    Object.values(META_VERIFICATIONS).some((v) => v !== "")
  );
};
