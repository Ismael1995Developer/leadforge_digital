/**
 * Fonte única do consentimento de cookies (LGPD). Guardado em cookie (não
 * localStorage) de propósito: as rotas de API precisam ler a mesma decisão
 * no servidor pra decidir se um evento vai à Meta CAPI (ver
 * `Back_end/src/lib/tracking/metaCapi.ts`) — localStorage não é visível lá.
 * Estrutura de referência: projeto UltraTech Sistemas (`Back_end/src/lib/cookies.ts`
 * + `useCookies.ts`), adaptado para as categorias já usadas neste projeto.
 */
import type { NextRequest } from "next/server";

export const COOKIE_CONSENT_NAME = "lfd_cookie_consent";
export const COOKIE_CONSENT_VERSION = 1;
/** Disparado no browser sempre que o consentimento é salvo — permite que
 *  componentes já montados (MetaPixel, GoogleAnalytics) reajam sem precisar
 *  de reload de página. */
export const COOKIE_CONSENT_CHANGE_EVENT = "lfd:cookie-consent-changed";
const COOKIE_CONSENT_MAX_AGE_DAYS = 365;

export interface CookieConsentCategories {
  analytics: boolean;
  marketing: boolean;
  functional: boolean;
}

export interface CookieConsentValue extends CookieConsentCategories {
  necessary: true;
  version: typeof COOKIE_CONSENT_VERSION;
  timestamp: string;
}

export function parseCookieConsent(
  raw: string | null | undefined,
): CookieConsentValue | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const p = parsed as Record<string, unknown>;
    if (p.version !== COOKIE_CONSENT_VERSION) return null;
    return {
      necessary: true,
      analytics: p.analytics === true,
      marketing: p.marketing === true,
      functional: p.functional === true,
      version: COOKIE_CONSENT_VERSION,
      timestamp: typeof p.timestamp === "string" ? p.timestamp : "",
    };
  } catch {
    return null;
  }
}

function serializeCookieConsent(categories: CookieConsentCategories): string {
  const value: CookieConsentValue = {
    necessary: true,
    ...categories,
    version: COOKIE_CONSENT_VERSION,
    timestamp: new Date().toISOString(),
  };
  return JSON.stringify(value);
}

/** Client-only: lê o cookie de consentimento no navegador. */
export function readConsentFromDocumentCookie(): CookieConsentValue | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie
    .split("; ")
    .find((row) => row.startsWith(`${COOKIE_CONSENT_NAME}=`));
  if (!match) return null;
  const raw = match.slice(COOKIE_CONSENT_NAME.length + 1);
  return parseCookieConsent(decodeURIComponent(raw));
}

/** Client-only: grava a decisão do visitante e avisa quem já está montado. */
export function writeConsentToDocumentCookie(
  categories: CookieConsentCategories,
): CookieConsentValue {
  const serialized = serializeCookieConsent(categories);
  if (typeof document !== "undefined") {
    const expires = new Date();
    expires.setTime(
      expires.getTime() + COOKIE_CONSENT_MAX_AGE_DAYS * 24 * 60 * 60 * 1000,
    );
    const secure = window.location.protocol === "https:" ? ";Secure" : "";
    document.cookie = `${COOKIE_CONSENT_NAME}=${encodeURIComponent(serialized)};expires=${expires.toUTCString()};path=/;SameSite=Lax${secure}`;
  }
  const value = parseCookieConsent(serialized) as CookieConsentValue;
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(COOKIE_CONSENT_CHANGE_EVENT, { detail: value }),
    );
  }
  return value;
}

/** Client-only: true só quando a categoria Marketing está ativa agora. Usar
 *  em todo ponto que chama `window.fbq` — cobre tanto "nunca consentiu"
 *  quanto "revogou no meio da mesma sessão" (o script já carregado não é
 *  removido, mas nosso código para de chamá-lo). */
export function hasLiveMarketingConsent(): boolean {
  return readConsentFromDocumentCookie()?.marketing === true;
}

/** Client-only: mesma ideia de `hasLiveMarketingConsent`, para a categoria
 *  Análise (Google Analytics). */
export function hasLiveAnalyticsConsent(): boolean {
  return readConsentFromDocumentCookie()?.analytics === true;
}

/** Server-only: lê o cookie de consentimento a partir de uma NextRequest
 *  (rotas de API). O parsing do header `Cookie` varia por runtime quanto a
 *  decodificar `%xx` automaticamente — tenta decodificado primeiro (como o
 *  cliente grava, ver `writeConsentToDocumentCookie`) e cai pro valor bruto
 *  se não bater, em vez de assumir um dos dois comportamentos. */
export function readConsentFromRequest(
  req: NextRequest,
): CookieConsentValue | null {
  const raw = req.cookies.get(COOKIE_CONSENT_NAME)?.value;
  if (!raw) return null;
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    // Já vinha decodificado — segue com o valor bruto.
  }
  return parseCookieConsent(decoded) ?? parseCookieConsent(raw);
}

/** Server-only: `false` tanto quando o visitante recusou quanto quando ainda
 *  não respondeu ao banner — no CAPI, tratamos "sem decisão" como "sem
 *  consentimento" (é o lado seguro para LGPD). */
export function hasMarketingConsentFromRequest(req: NextRequest): boolean {
  return readConsentFromRequest(req)?.marketing === true;
}
