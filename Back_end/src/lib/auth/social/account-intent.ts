/**
 * Feature-076.6 — intenção de conta (vincular ou reautenticar), gravada por
 * uma rota COM SESSÃO antes de sair para o provedor. Módulo PURO.
 *
 * O callback do provedor não tem a sessão em mãos; ele lê esta intenção para
 * saber que a ida ao provedor não é login nem cadastro. A intenção:
 * - é assinada com HMAC (chave derivada do `AUTH_SECRET`, própria desta
 *   finalidade) SOBRE o vínculo do navegador + o conteúdo: outro navegador, ou
 *   um conteúdo trocado, não confere;
 * - leva o usuário da sessão que pediu, a finalidade, o provedor, o destino de
 *   volta (lista fechada) e o instante em que foi criada;
 * - vale `SOCIAL_REAUTH_WINDOW_MS` (5 min): depois disso a ida ao provedor
 *   não confirma nada.
 *
 * Ela não basta sozinha: o ticket que o callback grava só é consumido por uma
 * rota com a sessão do MESMO usuário (docs/features/Feature-076-login-social.md,
 * §7.10).
 */

import { createHmac, timingSafeEqual } from "node:crypto";

import type { SocialProviderKey } from "./providers";
import { isRecentReauth, SOCIAL_REAUTH_WINDOW_MS } from "./resolve";
import { wellFormedSocialSecret } from "./ticket";

type Env = Record<string, string | undefined>;

export const SOCIAL_ACCOUNT_INTENT_VERSION = 1 as const;

export type SocialAccountIntentPurpose = "link" | "reauth";

/**
 * Telas de segurança da conta para onde o callback devolve (lista fechada).
 * 076.7: também o painel do cadastro, para a conta ainda sem organização.
 */
export const SOCIAL_ACCOUNT_RETURN_PATHS = [
  "/flow/configuracoes",
  "/cadastro/painel",
] as const;
export type SocialAccountReturnPath =
  (typeof SOCIAL_ACCOUNT_RETURN_PATHS)[number];

export function socialAccountReturnPath(raw: unknown): SocialAccountReturnPath {
  return (SOCIAL_ACCOUNT_RETURN_PATHS as readonly unknown[]).includes(raw)
    ? (raw as SocialAccountReturnPath)
    : SOCIAL_ACCOUNT_RETURN_PATHS[0];
}

export interface SocialAccountIntent {
  v: typeof SOCIAL_ACCOUNT_INTENT_VERSION;
  purpose: SocialAccountIntentPurpose;
  userId: string;
  provider: SocialProviderKey;
  returnTo: SocialAccountReturnPath;
  /** Instante (ms) em que a rota com sessão criou a intenção. */
  iat: number;
}

const USER_ID = /^[A-Za-z0-9_-]{1,64}$/;

function parseIntent(raw: unknown): SocialAccountIntent | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  const keys = Object.keys(value).sort().join(",");
  if (keys !== "iat,provider,purpose,returnTo,userId,v") return null;
  if (value.v !== SOCIAL_ACCOUNT_INTENT_VERSION) return null;
  if (value.purpose !== "link" && value.purpose !== "reauth") return null;
  if (value.provider !== "google" && value.provider !== "microsoft") {
    return null;
  }
  if (typeof value.userId !== "string" || !USER_ID.test(value.userId)) {
    return null;
  }
  if (socialAccountReturnPath(value.returnTo) !== value.returnTo) return null;
  if (typeof value.iat !== "number" || !Number.isSafeInteger(value.iat)) {
    return null;
  }
  return {
    v: SOCIAL_ACCOUNT_INTENT_VERSION,
    purpose: value.purpose,
    userId: value.userId,
    provider: value.provider,
    returnTo: value.returnTo as SocialAccountReturnPath,
    iat: value.iat,
  };
}

function intentKey(env: Env): string | null {
  const secret = env.AUTH_SECRET;
  if (!secret || secret.length < 16) return null;
  return createHmac("sha256", secret)
    .update("feature-076.6:social-account-intent")
    .digest("hex");
}

function mac(key: string, binding: string, payload: string): string {
  return createHmac("sha256", key)
    .update(`${binding}.${payload}`)
    .digest("base64url");
}

/** `<payload base64url>.<hmac>`; `null` sem AUTH_SECRET ou vínculo inválido. */
export function signSocialAccountIntent(
  intent: SocialAccountIntent,
  browserBinding: string,
  env: Env = process.env,
): string | null {
  const key = intentKey(env);
  if (!key || !wellFormedSocialSecret(browserBinding)) return null;
  if (!parseIntent(intent)) return null;
  const payload = Buffer.from(JSON.stringify(intent)).toString("base64url");
  return `${payload}.${mac(key, browserBinding, payload)}`;
}

/**
 * Intenção do cookie, se a assinatura conferir com ESTE vínculo e ela ainda
 * estiver na janela. Qualquer dúvida: `null`.
 */
export function readSocialAccountIntent(
  value: string | null | undefined,
  browserBinding: string | null | undefined,
  now: number,
  env: Env = process.env,
): SocialAccountIntent | null {
  const key = intentKey(env);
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
  let intent: SocialAccountIntent | null;
  try {
    intent = parseIntent(
      JSON.parse(Buffer.from(payload, "base64url").toString("utf8")),
    );
  } catch {
    return null;
  }
  if (!intent || !isRecentReauth(intent.iat, now, SOCIAL_REAUTH_WINDOW_MS)) {
    return null;
  }
  return intent;
}
