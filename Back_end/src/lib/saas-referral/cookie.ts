/**
 * Cookie de indicação `lf_ref` (Feature-038.1). Guarda SÓ o código (formato
 * validado em `normalizeReferralCode`), definido pelo servidor em `/assinar`
 * e lido no cadastro; o servidor revalida o código antes de usar. Janela de
 * 30 dias (decisão do dono, 2026-11-16). Funções puras.
 */

import { normalizeReferralCode } from "./code";

export const REFERRAL_COOKIE = "lf_ref";
export const REFERRAL_COOKIE_DAYS = 30;
export const REFERRAL_COOKIE_MAX_AGE = REFERRAL_COOKIE_DAYS * 24 * 60 * 60;

/** Opções do `Set-Cookie`: HttpOnly (a página nunca lê), Lax e só https em produção. */
export function referralCookieOptions(secure: boolean) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure,
    path: "/",
    maxAge: REFERRAL_COOKIE_MAX_AGE,
  };
}

/**
 * Código a usar no cadastro: o enviado no corpo (link com `?ref=`) vale mais
 * que o cookie; qualquer um fora do formato é descartado.
 */
export function resolveSignupRef(
  bodyRef: unknown,
  cookieValue: unknown,
): string | null {
  return normalizeReferralCode(bodyRef) ?? normalizeReferralCode(cookieValue);
}
