/**
 * Token do checkout hospedado da Ultratech — assinado, sem estado.
 *
 * Mesmo molde do token de sessão do checkout self-service
 * (`lib/checkout/session-token.ts`): HMAC-SHA256 sobre `AUTH_SECRET`, com
 * prefixo de domínio próprio para que um token de outro uso nunca valide aqui.
 * O id do projeto/cliente só viaja dentro do payload assinado; nunca é
 * parâmetro solto da URL.
 *
 * O valor devido (em centavos) também vai assinado: o link fica preso ao preço
 * da emissão. Se o valor mudar depois (ex.: o cliente assinou outro plano), o
 * link antigo deixa de valer em vez de cobrar um preço que ninguém mostrou.
 *
 * Formato: `base64url(JSON{k,r,v,e}).hmac`. Server-only (`node:crypto`).
 */

import { createHmac, timingSafeEqual } from "node:crypto";

export const ULTRATECH_CHECKOUT_TTL_MS = 48 * 60 * 60 * 1000;
const DOMAIN = "ultratech-checkout:v1:";
const MAX_TOKEN_LENGTH = 600;

export type UltratechCheckoutKind = "projeto" | "plano";

export interface UltratechCheckoutClaims {
  kind: UltratechCheckoutKind;
  /** projectId (projeto) ou clientId (plano), no espaço solar. */
  reference: string;
  /** Valor devido na emissão, em centavos inteiros. */
  valorCentavos: number;
  /** Expiração (epoch ms). */
  expiresAt: number;
}

function secret(): string {
  return process.env.AUTH_SECRET ?? "";
}

function sign(payload: string): string {
  return createHmac("sha256", secret())
    .update(`${DOMAIN}${payload}`)
    .digest("base64url");
}

/** `null` quando o servidor não tem segredo ou o pedido não é cobrável. */
export function signUltratechCheckoutToken(
  input: {
    kind: UltratechCheckoutKind;
    reference: string;
    valorCentavos: number;
  },
  now: number = Date.now(),
): { token: string; expiresAt: number } | null {
  if (!secret()) return null;
  if (
    (input.kind !== "projeto" && input.kind !== "plano") ||
    !input.reference ||
    !Number.isInteger(input.valorCentavos) ||
    input.valorCentavos <= 0
  ) {
    return null;
  }
  const expiresAt = now + ULTRATECH_CHECKOUT_TTL_MS;
  const payload = Buffer.from(
    JSON.stringify({
      k: input.kind,
      r: input.reference,
      v: input.valorCentavos,
      e: expiresAt,
    }),
  ).toString("base64url");
  return { token: `${payload}.${sign(payload)}`, expiresAt };
}

/** Confere assinatura, formato e validade. Qualquer falha → `null`. */
export function verifyUltratechCheckoutToken(
  token: string | null | undefined,
  now: number = Date.now(),
): UltratechCheckoutClaims | null {
  if (!token || token.length > MAX_TOKEN_LENGTH || !secret()) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payload, signature] = parts;
  if (!payload || !signature) return null;
  const expected = sign(payload);
  if (signature.length !== expected.length) return null;
  try {
    if (!timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) {
      return null;
    }
    const parsed = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    ) as { k?: unknown; r?: unknown; v?: unknown; e?: unknown };
    if (
      (parsed.k !== "projeto" && parsed.k !== "plano") ||
      typeof parsed.r !== "string" ||
      !parsed.r ||
      parsed.r.length > 60 ||
      typeof parsed.v !== "number" ||
      !Number.isInteger(parsed.v) ||
      parsed.v <= 0 ||
      typeof parsed.e !== "number" ||
      !Number.isFinite(parsed.e) ||
      now > parsed.e
    ) {
      return null;
    }
    return {
      kind: parsed.k,
      reference: parsed.r,
      valorCentavos: parsed.v,
      expiresAt: parsed.e,
    };
  } catch {
    return null;
  }
}
