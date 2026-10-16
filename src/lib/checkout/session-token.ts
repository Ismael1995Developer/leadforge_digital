/**
 * Token de sessão do checkout self-service (PR 4E.4) — assinado, sem estado.
 *
 * Substitui o `?c=<clientId>` da URL antiga: um identificador interno não é
 * credencial. O token amarra `dealId` + `sitePackageId` + expiração e é
 * assinado com HMAC-SHA256 sobre `AUTH_SECRET` (mesmo padrão do selo de
 * dispositivo confiável do 2FA, com separação de domínio no prefixo para que
 * um token de outro uso nunca valide aqui). Trocar `AUTH_SECRET` invalida
 * todos. Server-only (`node:crypto`).
 *
 * Formato: `base64url(JSON{d,p,e}).hmac` — curto o bastante para a URL.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

export const CHECKOUT_SESSION_TTL_MS = 48 * 60 * 60 * 1000;
const DOMAIN = "checkout-session:v1:";

export interface CheckoutSessionClaims {
  dealId: string;
  sitePackageId: string;
}

function secret(): string {
  return process.env.AUTH_SECRET ?? "";
}

function sign(payload: string): string {
  return createHmac("sha256", secret())
    .update(`${DOMAIN}${payload}`)
    .digest("base64url");
}

/** `null` quando o servidor não tem segredo (nunca assina com chave vazia). */
export function signCheckoutSession(
  claims: CheckoutSessionClaims,
  now: number = Date.now(),
): string | null {
  if (!secret()) return null;
  const payload = Buffer.from(
    JSON.stringify({
      d: claims.dealId,
      p: claims.sitePackageId,
      e: now + CHECKOUT_SESSION_TTL_MS,
    }),
  ).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function verifyCheckoutSession(
  token: string | null | undefined,
  now: number = Date.now(),
): CheckoutSessionClaims | null {
  if (!token || token.length > 600 || !secret()) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payload, signature] = parts;
  const expected = sign(payload);
  if (signature.length !== expected.length) return null;
  try {
    if (!timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) {
      return null;
    }
    const parsed = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    ) as { d?: unknown; p?: unknown; e?: unknown };
    if (
      typeof parsed.d !== "string" ||
      typeof parsed.p !== "string" ||
      typeof parsed.e !== "number" ||
      !Number.isFinite(parsed.e) ||
      now > parsed.e
    ) {
      return null;
    }
    return { dealId: parsed.d, sitePackageId: parsed.p };
  } catch {
    return null;
  }
}
