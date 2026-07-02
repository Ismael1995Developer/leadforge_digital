/**
 * "Dispositivo confiável" para o step-up de 2FA. Selo auto-contido e assinado
 * (HMAC-SHA256 com AUTH_SECRET) — sem estado no banco. Formato:
 *   `userId.expiryMs.hmac`
 * Se o AUTH_SECRET mudar, todos os selos são invalidados (revogação global).
 * Server-only (usa node:crypto).
 */

import { createHmac, timingSafeEqual } from "crypto";

const TRUST_DAYS = 20;
export const TRUST_COOKIE = "lf_td";
export const TRUST_MAX_AGE = TRUST_DAYS * 24 * 60 * 60; // segundos

function secret(): string {
  return process.env.AUTH_SECRET ?? "";
}

function sign(payload: string): string {
  return createHmac("sha256", secret()).update(payload).digest("base64url");
}

/** Gera o selo de confiança para um usuário (válido por TRUST_DAYS). */
export function signTrustToken(userId: string): string {
  const exp = Date.now() + TRUST_DAYS * 24 * 60 * 60 * 1000;
  const payload = `${encodeURIComponent(userId)}.${exp}`;
  return `${payload}.${sign(payload)}`;
}

/** Valida o selo: assinatura íntegra, não expirado e do mesmo usuário. */
export function verifyTrustToken(token: string, userId: string): boolean {
  if (!token || !secret()) return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [uid, expStr, sig] = parts;
  if (decodeURIComponent(uid) !== userId) return false;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || Date.now() > exp) return false;
  const expected = sign(`${uid}.${expStr}`);
  if (sig.length !== expected.length) return false;
  try {
    return timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
  } catch {
    return false;
  }
}
