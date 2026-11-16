/**
 * Cookie de cadastro pendente (Feature-033.C1).
 *
 * Grudado ao navegador que recebeu o código/link: `lf_pending_verify` =
 * `<userId>.<expiraEmSegundos>.<hmac>`, HttpOnly, assinado com AUTH_SECRET.
 * Só é gravado quando um código ou link foi realmente emitido; as rotas de
 * verificar e reenviar usam este vínculo do servidor em vez do e-mail guardado
 * no estado React da aba. Não revela nada: sem cookie válido o fluxo cai no
 * caminho genérico por e-mail.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export const PENDING_VERIFY_COOKIE = "lf_pending_verify";
export const PENDING_VERIFY_TTL_S = 24 * 60 * 60;

function secret(): string | null {
  const value = process.env.AUTH_SECRET;
  return value ? value : null;
}

function sign(payload: string, key: string): string {
  return createHmac("sha256", `${key}:pending-verify`)
    .update(payload)
    .digest("base64url");
}

export function signPendingVerify(
  userId: string,
  now: Date = new Date(),
): string | null {
  const key = secret();
  if (!key) return null;
  const exp = Math.floor(now.getTime() / 1000) + PENDING_VERIFY_TTL_S;
  const payload = `${userId}.${exp}`;
  return `${payload}.${sign(payload, key)}`;
}

/** `userId` do cookie válido (assinatura e prazo), ou `null`. */
export function readPendingVerify(
  value: string | undefined | null,
  now: Date = new Date(),
): string | null {
  const key = secret();
  if (!key || !value) return null;
  const parts = value.split(".");
  if (parts.length !== 3) return null;
  const [userId, expRaw, mac] = parts as [string, string, string];
  if (!/^[A-Za-z0-9_-]{8,40}$/.test(userId) || !/^\d{9,12}$/.test(expRaw)) {
    return null;
  }
  const expected = Buffer.from(sign(`${userId}.${expRaw}`, key));
  const given = Buffer.from(mac);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return null;
  }
  return Number(expRaw) * 1000 > now.getTime() ? userId : null;
}

export function pendingVerifyCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: PENDING_VERIFY_TTL_S,
  };
}
