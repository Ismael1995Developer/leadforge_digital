/**
 * MetaVerification Component
 *
 * Este componente não pode ser usado diretamente como JSX no Next.js.
 * As meta tags devem ser adicionadas via metadata ou através de um componente
 * que retorna null mas exporta as tags para serem usadas no head.
 *
 * Para uso, importe getMetaVerifications() e adicione ao metadata do layout.
 */
import { META_VERIFICATIONS } from "@backend/lib/tracking/config";

export function getMetaVerifications() {
  const tags: Array<{ name: string; content: string }> = [];

  if (META_VERIFICATIONS.google) {
    tags.push({
      name: "google-site-verification",
      content: META_VERIFICATIONS.google,
    });
  }

  if (META_VERIFICATIONS.bing) {
    tags.push({
      name: "msvalidate.01",
      content: META_VERIFICATIONS.bing,
    });
  }

  if (META_VERIFICATIONS.yandex) {
    tags.push({
      name: "yandex-verification",
      content: META_VERIFICATIONS.yandex,
    });
  }

  if (META_VERIFICATIONS.facebook) {
    tags.push({
      name: "facebook-domain-verification",
      content: META_VERIFICATIONS.facebook,
    });
  }

  return tags;
}

// Componente vazio para compatibilidade (meta tags são adicionadas via metadata)
export function MetaVerification() {
  return null;
}
