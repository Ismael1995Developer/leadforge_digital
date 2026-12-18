/**
 * Feature-076 — identidade externa a partir dos claims do id_token. Módulo
 * PURO.
 *
 * O Auth.js (oauth4webapi) já confere `state`, PKCE, `nonce`, `iss`, `aud`,
 * `azp`, `exp` e `iat` antes de entregar o `profile`. Esta função é a segunda
 * barreira: confere de novo emissor e audiência com a regra de cada provedor e
 * monta a identidade que o resto do sistema usa. Qualquer dúvida recusa.
 *
 * Regras (docs/features/Feature-076-login-social.md, §5.2 e §5.3):
 * - a conta externa é `(issuer, subject)`; e-mail, `upn`, `preferred_username`
 *   e nome nunca são chave;
 * - só o Gmail comprova a titularidade do e-mail: conta Google com endereço
 *   `@gmail.com` (ou `@googlemail.com`), `email_verified === true` e sem `hd`.
 *   Conta Google com e-mail externo (endereço de outro domínio cadastrado no
 *   Google), Workspace (`hd`) e Microsoft (pessoal ou corporativa) passam pelo
 *   código por e-mail. Domínio corporativo nunca comprova.
 */

import type { SocialProviderKey } from "./providers";

export const GOOGLE_ISSUER = "https://accounts.google.com";
const GOOGLE_ISSUERS = new Set([GOOGLE_ISSUER, "accounts.google.com"]);

/** Tenant fixo das contas Microsoft pessoais (Outlook, Hotmail, Live). */
export const MICROSOFT_CONSUMER_TENANT_ID =
  "9188040d-6c67-4c5b-b112-36a304b66dad";

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MICROSOFT_ISSUER =
  /^https:\/\/login\.microsoftonline\.com\/([0-9a-f-]{36})\/v2\.0$/;
/** Visível em ASCII, sem espaço nem controle; o limite do Google é 255. */
const SUBJECT = /^[\x21-\x7e]{1,255}$/;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,253}$/;
/** Domínios do próprio Gmail: a caixa é do Google, que comprova a posse. */
const GMAIL_DOMAINS = new Set(["gmail.com", "googlemail.com"]);

export type SocialClaimsRefusal =
  "issuer" | "audience" | "subject" | "tenant" | "malformed";

export interface SocialIdentity {
  provider: SocialProviderKey;
  /** Emissor normalizado: parte da chave da conta externa. */
  issuer: string;
  /** Identificador estável do provedor: parte da chave da conta externa. */
  subject: string;
  /** E-mail informado pelo provedor, em minúsculas, só para exibir e avisar. */
  email: string | null;
  /** O provedor comprova que a pessoa é dona do e-mail (§5.3). */
  emailOwnershipProven: boolean;
  name: string | null;
  /** Microsoft: `personal` ou `work`. Informativo, nunca vira permissão. */
  microsoftAccountType: "personal" | "work" | null;
}

export type SocialClaimsResult =
  | { ok: true; identity: SocialIdentity }
  | { ok: false; reason: SocialClaimsRefusal };

type Claims = Record<string, unknown>;

/** `aud` igual ao client id; lista só com um valor ou com `azp` igual. */
export function audienceMatches(claims: Claims, clientId: string): boolean {
  if (!clientId) return false;
  const aud = claims.aud;
  if (typeof aud === "string") return aud === clientId;
  if (!Array.isArray(aud) || !aud.includes(clientId)) return false;
  return aud.length === 1 || claims.azp === clientId;
}

/** Emissor do Google normalizado, ou `null` se não for o Google. */
export function normalizeGoogleIssuer(iss: unknown): string | null {
  return typeof iss === "string" && GOOGLE_ISSUERS.has(iss)
    ? GOOGLE_ISSUER
    : null;
}

/** Tenant do emissor da Microsoft (`…/{tid}/v2.0`), ou `null`. */
export function microsoftIssuerTenant(iss: unknown): string | null {
  if (typeof iss !== "string") return null;
  const tid = MICROSOFT_ISSUER.exec(iss)?.[1];
  return tid && GUID.test(tid) ? tid : null;
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed && trimmed.length <= max ? trimmed : null;
}

function email(value: unknown): string | null {
  const v = text(value, 320)?.toLowerCase() ?? null;
  return v && EMAIL.test(v) ? v : null;
}

/** Endereço do próprio Gmail (o e-mail já vem em minúsculas). */
export function isGmailAddress(mail: string | null): boolean {
  if (!mail) return false;
  return GMAIL_DOMAINS.has(mail.slice(mail.lastIndexOf("@") + 1));
}

/**
 * Regra única de titularidade do Google (§5.3): Gmail, `email_verified`
 * exatamente `true` e nenhum `hd`. Qualquer outra combinação pede o código.
 * `hd` presente com qualquer valor (até vazio ou nulo) conta como Workspace.
 */
export function googleEmailOwnershipProven(
  claims: Claims,
  mail: string | null,
): boolean {
  if (Object.prototype.hasOwnProperty.call(claims, "hd")) return false;
  return claims.email_verified === true && isGmailAddress(mail);
}

export function socialIdentityFromClaims(
  provider: SocialProviderKey,
  claims: Claims | null | undefined,
  clientId: string,
): SocialClaimsResult {
  if (!claims || typeof claims !== "object") {
    return { ok: false, reason: "malformed" };
  }
  if (!audienceMatches(claims, clientId)) {
    return { ok: false, reason: "audience" };
  }
  const subject = typeof claims.sub === "string" ? claims.sub : "";
  if (!SUBJECT.test(subject)) return { ok: false, reason: "subject" };

  const name = text(claims.name, 200);
  const mail = email(claims.email);

  if (provider === "google") {
    const issuer = normalizeGoogleIssuer(claims.iss);
    if (!issuer) return { ok: false, reason: "issuer" };
    return {
      ok: true,
      identity: {
        provider,
        issuer,
        subject,
        email: mail,
        emailOwnershipProven: googleEmailOwnershipProven(claims, mail),
        name,
        microsoftAccountType: null,
      },
    };
  }

  const issuerTenant = microsoftIssuerTenant(claims.iss);
  if (!issuerTenant) return { ok: false, reason: "issuer" };
  // O `tid` do token tem de ser o mesmo do emissor: senão a identidade de um
  // diretório poderia se passar pela de outro.
  if (claims.tid !== issuerTenant) return { ok: false, reason: "tenant" };
  return {
    ok: true,
    identity: {
      provider,
      issuer: `https://login.microsoftonline.com/${issuerTenant}/v2.0`,
      subject,
      email: mail,
      // Microsoft nunca comprova: pessoal sem `email_verified`, corporativa
      // pelo domínio (risco nOAuth). Sempre código por e-mail.
      emailOwnershipProven: false,
      name,
      microsoftAccountType:
        issuerTenant === MICROSOFT_CONSUMER_TENANT_ID ? "personal" : "work",
    },
  };
}
