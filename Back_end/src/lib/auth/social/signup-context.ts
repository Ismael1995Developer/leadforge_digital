/**
 * Feature-076.5 — contexto original do cadastro social.
 *
 * O cadastro começa numa tela de produto (hoje: o teste grátis do LegisPro,
 * Feature-074) e passa pelo Google ou pela Microsoft. O que a pessoa escolheu
 * ANTES de sair (produto, intenção, indicação) não pode ser trocado na volta.
 * Por isso:
 * - `/api/auth/social/iniciar` grava este contexto num cookie httpOnly
 *   assinado com HMAC (chave derivada do AUTH_SECRET) e AMARRADO ao cookie de
 *   vínculo do navegador gerado na mesma chamada: o contexto de outra
 *   tentativa, ou de outro navegador, não confere;
 * - o callback do provedor confere a assinatura e grava o contexto no ticket
 *   `signup` (`SocialAuthTicket.signupContext`). Dali em diante só vale o que
 *   está no banco; o corpo da requisição nunca escolhe produto ou intenção.
 *
 * Lista fechada: só o contexto da 074 (LegisPro, teste). Compra ("assinar") e
 * Flow continuam pelo cadastro com e-mail e senha.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

import { normalizeReferralCode } from "@backend/lib/saas-referral/code";

import { wellFormedSocialSecret } from "./ticket";

type Env = Record<string, string | undefined>;

export const SOCIAL_SIGNUP_CONTEXT_VERSION = 1;

export interface SocialSignupContext {
  v: typeof SOCIAL_SIGNUP_CONTEXT_VERSION;
  productKey: "erp_juridico";
  intent: "trial";
  /** Código de indicação já normalizado, ou `null`. */
  ref: string | null;
}

/** Monta o contexto a partir do pedido do início. `null` = fora da lista. */
export function buildSocialSignupContext(input: {
  productKey: string;
  intent: string;
  ref?: string | null;
}): SocialSignupContext | null {
  if (input.productKey !== "erp_juridico" || input.intent !== "trial") {
    return null;
  }
  return {
    v: SOCIAL_SIGNUP_CONTEXT_VERSION,
    productKey: "erp_juridico",
    intent: "trial",
    ref: normalizeReferralCode(input.ref ?? undefined),
  };
}

/** Lê um contexto já gravado (banco ou cookie). Qualquer desvio: `null`. */
export function parseSocialSignupContext(
  raw: unknown,
): SocialSignupContext | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  const keys = Object.keys(value).sort().join(",");
  if (keys !== "intent,productKey,ref,v") return null;
  if (value.v !== SOCIAL_SIGNUP_CONTEXT_VERSION) return null;
  if (value.productKey !== "erp_juridico" || value.intent !== "trial") {
    return null;
  }
  if (value.ref !== null && typeof value.ref !== "string") return null;
  const ref =
    value.ref === null ? null : normalizeReferralCode(value.ref as string);
  if (value.ref !== null && ref !== value.ref) return null;
  return {
    v: SOCIAL_SIGNUP_CONTEXT_VERSION,
    productKey: "erp_juridico",
    intent: "trial",
    ref,
  };
}

function contextKey(env: Env): string | null {
  const secret = env.AUTH_SECRET;
  if (!secret || secret.length < 16) return null;
  return createHmac("sha256", secret)
    .update("feature-076.5:social-signup-context")
    .digest("hex");
}

function mac(key: string, binding: string, payload: string): string {
  return createHmac("sha256", key)
    .update(`${binding}.${payload}`)
    .digest("base64url");
}

/**
 * Valor do cookie: `<payload base64url>.<hmac>`, com o HMAC sobre o vínculo
 * do navegador + o payload. `null` sem AUTH_SECRET (quem chama recusa).
 */
export function signSocialSignupContext(
  context: SocialSignupContext,
  browserBinding: string,
  env: Env = process.env,
): string | null {
  const key = contextKey(env);
  if (!key || !wellFormedSocialSecret(browserBinding)) return null;
  const payload = Buffer.from(JSON.stringify(context)).toString("base64url");
  return `${payload}.${mac(key, browserBinding, payload)}`;
}

/** Contexto do cookie, se a assinatura conferir com ESTE vínculo. */
export function readSocialSignupContext(
  value: string | null | undefined,
  browserBinding: string | null | undefined,
  env: Env = process.env,
): SocialSignupContext | null {
  const key = contextKey(env);
  if (!key || !value || !wellFormedSocialSecret(browserBinding)) return null;
  if (value.length > 1024) return null;
  const parts = value.split(".");
  if (parts.length !== 2) return null;
  const [payload, given] = parts as [string, string];
  if (!/^[A-Za-z0-9_-]+$/.test(payload) || !/^[A-Za-z0-9_-]{43}$/.test(given)) {
    return null;
  }
  const expected = Buffer.from(mac(key, browserBinding, payload));
  const received = Buffer.from(given);
  if (
    expected.length !== received.length ||
    !timingSafeEqual(expected, received)
  ) {
    return null;
  }
  try {
    return parseSocialSignupContext(
      JSON.parse(Buffer.from(payload, "base64url").toString("utf8")),
    );
  } catch {
    return null;
  }
}
