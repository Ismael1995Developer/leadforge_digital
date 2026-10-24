/**
 * Logos enviados pelo painel: só imagem RASTER, reconhecida pelos BYTES.
 *
 * SVG é XML e pode carregar `<script>`; servido como `image/svg+xml` na origem
 * do painel, abre XSS armazenado. Por isso SVG não é aceito: nem pelo MIME que
 * o navegador declara, nem pela extensão do nome — as duas mentem juntas. O
 * formato vem da assinatura (`verifySignature`, o mesmo primitivo dos anexos
 * de Tickets) e a extensão gravada é a do formato detectado, nunca a do nome.
 */

import { verifySignature } from "@backend/lib/tickets/file-signature";

export const LOGO_FORMATS_LABEL = "PNG, JPG ou WebP";

const FORMATS = [
  { ext: ".png", mime: "image/png" },
  { ext: ".jpg", mime: "image/jpeg" },
  { ext: ".webp", mime: "image/webp" },
] as const;

export type LogoFormat = (typeof FORMATS)[number];

/** Formato real da imagem, ou `null` se não for PNG/JPEG/WebP de verdade. */
export function detectLogoFormat(bytes: Uint8Array): LogoFormat | null {
  const head = bytes.subarray(0, 64);
  for (const format of FORMATS) {
    if (verifySignature(`logo${format.ext}`, head).ok) return format;
  }
  return null;
}

/**
 * Cabeçalhos para servir um logo publicamente. O arquivo é só imagem: nada
 * dele precisa executar. Um `.svg` antigo (enviado antes da proibição) desce
 * como `attachment` e sandboxed — continua aparecendo em `<img>`, mas aberto
 * direto na barra de endereço não roda script.
 */
export function logoServingHeaders(mime: string): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": mime,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
  };
  if (!/^image\/(png|jpeg|webp)$/i.test(mime)) {
    headers["Content-Disposition"] = 'attachment; filename="logo"';
  }
  return headers;
}
