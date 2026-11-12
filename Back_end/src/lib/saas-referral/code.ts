/**
 * Código de indicação (Feature-021.6). Funções PURAS.
 *
 * Alfabeto sem 0/O/1/I/L para não errar ao ditar. O código chega do navegador
 * (`?ref=`), então é normalizado e validado antes de qualquer consulta.
 */

import { randomInt } from "crypto";

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const REFERRAL_CODE_LENGTH = 8;

export function generateReferralCode(): string {
  let out = "";
  for (let i = 0; i < REFERRAL_CODE_LENGTH; i++) {
    out += ALPHABET[randomInt(ALPHABET.length)];
  }
  return out;
}

/** Normaliza o código vindo da URL; `null` se não tiver o formato válido. */
export function normalizeReferralCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value.trim().toUpperCase();
  if (code.length !== REFERRAL_CODE_LENGTH) return null;
  for (const ch of code) if (!ALPHABET.includes(ch)) return null;
  return code;
}

/** Comissão em centavos: pontos-base (100 = 1%) sobre o valor, arredondada. */
export function commissionOf(amountCents: number, bps: number): number {
  if (!Number.isInteger(amountCents) || amountCents <= 0) return 0;
  if (!Number.isInteger(bps) || bps <= 0) return 0;
  return Math.round((amountCents * bps) / 10_000);
}

/** Recompensa da indicação: assentos extras no plano de quem indicou. */
export const REFERRAL_REWARD = {
  productKey: "leadforge_flow",
  moduleKey: "flow.crm",
  metric: "users",
  amount: 2,
  months: 12,
} as const;
