/**
 * Atribuição de campanha (fbc/fbp + UTMs) persistida no client para viajar
 * até o checkout — o cadastro roda em crm.leadforgedigital.com.br, um
 * subdomínio sem acesso ao sessionStorage do site institucional, então a
 * atribuição precisa ser anexada na querystring do link de inscrição.
 *
 * Complementa (não substitui) a extração server-side de fbc/fbp em
 * `metaCapi.ts`: aqui cobrimos o caso do clique acontecer antes do pixel
 * (lazyOnload) terminar de gravar o cookie `_fbc`.
 */

const STORAGE_KEY = "lf_attribution";
const UTM_KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
] as const;

export type MetaAttribution = Partial<
  Record<"fbc" | "fbp" | (typeof UTM_KEYS)[number], string>
>;

function readCookie(name: string): string | null {
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]+)`));
  return match ? decodeURIComponent(match[1]) : null;
}

function readStoredAttribution(): MetaAttribution {
  try {
    return JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "{}");
  } catch {
    return {};
  }
}

function writeStoredAttribution(attribution: MetaAttribution): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(attribution));
  } catch {
    // Navegação e conversão continuam mesmo quando storage está bloqueado.
  }
}

/** Chamar uma vez no mount da página (ver `PlataformaPixelEvents`). */
export function captureAttribution(): void {
  if (typeof window === "undefined") return;

  const params = new URLSearchParams(window.location.search);
  const fbclid = params.get("fbclid");

  let fbc = readCookie("_fbc");
  if (!fbc && fbclid) {
    fbc = `fb.1.${Date.now()}.${fbclid}`;
    document.cookie = `_fbc=${fbc};max-age=7776000;path=/;domain=.leadforgedigital.com.br`;
  }

  const attribution: MetaAttribution = { ...readStoredAttribution() };
  if (fbc) attribution.fbc = fbc;
  const fbp = readCookie("_fbp");
  if (fbp) attribution.fbp = fbp;
  for (const key of UTM_KEYS) {
    const value = params.get(key);
    if (value) attribution[key] = value;
  }

  if (Object.keys(attribution).length === 0) return;
  writeStoredAttribution(attribution);
}

/**
 * Devolve a atribuição mais recente para persistir no CRM local. Atualiza os
 * cookies antes da leitura porque `_fbp` pode ser criado depois do primeiro
 * mount, quando o script do Pixel termina de carregar.
 */
export function getMetaAttribution(): MetaAttribution {
  if (typeof window === "undefined") return {};

  captureAttribution();
  const attribution: MetaAttribution = { ...readStoredAttribution() };
  const fbc = readCookie("_fbc");
  const fbp = readCookie("_fbp");
  if (fbc) attribution.fbc = fbc;
  if (fbp) attribution.fbp = fbp;
  writeStoredAttribution(attribution);
  return attribution;
}

/** Anexa a atribuição capturada nesta sessão à URL de checkout informada. */
export function buildCheckoutUrl(baseUrl: string): string {
  if (typeof window === "undefined") return baseUrl;

  const entries = Object.entries(getMetaAttribution()).filter(([, v]) =>
    Boolean(v),
  ) as [string, string][];
  if (entries.length === 0) return baseUrl;

  const url = new URL(baseUrl, window.location.origin);
  for (const [key, value] of entries) url.searchParams.set(key, value);
  return url.toString();
}
