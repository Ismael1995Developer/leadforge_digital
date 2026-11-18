/**
 * Imagem e rotas públicas dos anúncios (Feature-038.4). Funções PURAS.
 * A imagem é só raster (PNG, JPG ou WebP, reconhecido pelos bytes — mesma
 * regra dos logos) e sai por rota pública com `nosniff` e CSP restrita.
 */

export const ANNOUNCEMENT_IMAGE_MAX_BYTES = 2 * 1024 * 1024;
export const ANNOUNCEMENT_IMAGE_DIR = "saas/anuncios";

/** Caminho público da imagem de um anúncio (a rota confere se está no ar). */
export function announcementImageUrl(id: string): string {
  return `/api/public/saas/anuncio-imagem/${id}`;
}

/** Posições que a rota pública atende (o painel do cliente usa `DASHBOARD`). */
export const PUBLIC_POSITIONS = [
  "LANDING",
  "PLANS",
  "UPGRADE",
  // Feature-044: todas as páginas públicas do site da LeadForge.
  "SITE",
] as const;
export type PublicPosition = (typeof PUBLIC_POSITIONS)[number];

export function parsePublicPosition(value: unknown): PublicPosition | null {
  return (PUBLIC_POSITIONS as readonly unknown[]).includes(value)
    ? (value as PublicPosition)
    : null;
}

/** Evento de métrica aceito. */
export const ANNOUNCEMENT_EVENTS = ["impression", "click"] as const;
export type AnnouncementEvent = (typeof ANNOUNCEMENT_EVENTS)[number];

/** Extensão (em minúsculas) → tipo servido. Só raster. */
export const IMAGE_MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};
