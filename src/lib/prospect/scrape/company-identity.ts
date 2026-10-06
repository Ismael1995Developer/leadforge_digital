/**
 * Sinais de identidade de uma empresa coletada pela Prospecção — funções
 * puras usadas pela deduplicação de `appendScrapeResults` (camada CRM e
 * camadas de ProspectCompany). Um sinal só serve se identificar UMA empresa:
 * valor compartilhado por muitas (perfil de rede social, 0800) nunca vira
 * chave, senão empresas diferentes são fundidas numa só.
 */

/**
 * Hosts em que milhares de empresas têm o "site": rede social, link na bio,
 * WhatsApp, perfil do Google, encurtador e agregador com perfil por caminho.
 * `instagram.com/loja_a` e `instagram.com/loja_b` são negócios diferentes —
 * o host não identifica nenhum dos dois. Casa o host e qualquer subdomínio
 * (`m.facebook.com`, `api.whatsapp.com`). Plataforma que dá um SUBDOMÍNIO
 * por cliente (`loja.wixsite.com`, `x.business.site`) não entra: lá o host
 * já é exclusivo da empresa.
 */
const SHARED_HOSTS = [
  // Redes sociais e mensageiros
  "instagram.com",
  "facebook.com",
  "fb.com",
  "fb.me",
  "m.me",
  "linkedin.com",
  "lnkd.in",
  "youtube.com",
  "youtu.be",
  "tiktok.com",
  "twitter.com",
  "x.com",
  "pinterest.com",
  "threads.net",
  "kwai.com",
  "whatsapp.com",
  "wa.me",
  "wa.link",
  "t.me",
  "telegram.me",
  // Link na bio
  "linktr.ee",
  "beacons.ai",
  "bio.link",
  "taplink.cc",
  "lnk.bio",
  "msha.ke",
  "solo.to",
  "about.me",
  // Google (perfil da empresa, Sites, Maps, encurtadores)
  "google.com",
  "google.com.br",
  "g.page",
  "g.co",
  "goo.gl",
  // Encurtadores
  "bit.ly",
  "tinyurl.com",
  "cutt.ly",
  "abre.ai",
  "encurtador.com.br",
  "rebrand.ly",
  "is.gd",
  // Agregadores com perfil por caminho
  "ifood.com.br",
  "anota.ai",
  "doctoralia.com.br",
  "booksy.com",
  "trinks.com",
  "jusbrasil.com.br",
  "mercadolivre.com.br",
  "shopee.com.br",
  "olx.com.br",
  "tripadvisor.com",
  "tripadvisor.com.br",
  "booking.com",
  "airbnb.com.br",
  "yelp.com",
] as const;

export function isSharedHost(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  return SHARED_HOSTS.some((d) => h === d || h.endsWith(`.${d}`));
}

/**
 * Host do site próprio da empresa (sem protocolo/`www`), ou `null` quando
 * ausente, inválido ou num host compartilhado — nesse caso o site não
 * identifica a empresa e não pode ser chave de deduplicação.
 */
export function normalizeDomain(
  website: string | null | undefined,
): string | null {
  if (!website?.trim()) return null;
  try {
    const withScheme = /^https?:\/\//i.test(website)
      ? website
      : `https://${website}`;
    const host = new URL(withScheme).hostname.toLowerCase();
    const domain = host.replace(/^www\./, "");
    if (!domain || isSharedHost(domain)) return null;
    return domain;
  } catch {
    return null;
  }
}

const MAPS_FEATURE_ID = /^0x[0-9a-f]+:0x[0-9a-f]+$/i;

/**
 * ID do lugar no Google Maps (feature id `0x…:0x…`) a partir do
 * `externalId` do scraper. O scraper cai na URL inteira quando não acha o
 * feature id — URL não é estável entre execuções, então não vira chave.
 */
export function googleMapsPlaceId(
  externalId: string | null | undefined,
): string | null {
  const value = externalId?.trim();
  return value && MAPS_FEATURE_ID.test(value) ? value : null;
}

/**
 * Telefone como chave de identidade: só dígitos, sem o DDI 55. `null` para
 * número curto demais (sem DDD) ou iniciado em 0 (0800/0300, prefixo de
 * operadora) — esses são compartilhados por redes e franquias inteiras.
 */
export function canonicalPhoneDigits(
  raw: string | null | undefined,
): string | null {
  let digits = (raw ?? "").replace(/\D/g, "");
  if (
    (digits.length === 12 || digits.length === 13) &&
    digits.startsWith("55")
  ) {
    digits = digits.slice(2);
  }
  if (digits.length < 10 || digits.length > 11 || digits.startsWith("0")) {
    return null;
  }
  return digits;
}
