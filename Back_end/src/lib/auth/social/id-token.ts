/**
 * Feature-076 — conferência da ASSINATURA do id_token, com o `jose` que o
 * Auth.js já instala (mesma versão, sem pacote novo).
 *
 * Por que existe: no fluxo por código, o oauth4webapi confere `iss`, `aud`,
 * `azp`, `exp`, `iat`, `sub` e `nonce`, mas não a assinatura (a OIDC Core
 * 3.1.3.7, item 6, permite quando o token vem direto do endpoint por TLS).
 * Esta camada confere a assinatura contra as chaves públicas do provedor, por
 * defesa em profundidade, antes de qualquer decisão de conta. A identidade é
 * montada dos claims VERIFICADOS aqui, nunca do `profile` do Auth.js.
 *
 * Regras:
 * - URL das chaves fixa por provedor (lista fechada). Na Microsoft, o tenant
 *   sai do `iss` do token e só passa se for GUID, com `tid` igual: não há como
 *   apontar a busca para outro host;
 * - só RS256 (o que os dois provedores usam). `none`, HS256 e afins recusam;
 * - emissor, audiência, `exp`/`iat` e `sub` conferidos de novo pelo `jose`;
 * - chave buscada com tempo limite e cache; falha de rede recusa
 *   (`unavailable`), nunca deixa passar.
 */

import {
  createRemoteJWKSet,
  decodeJwt,
  errors,
  jwtVerify,
  type JWTPayload,
  type JWTVerifyGetKey,
} from "jose";

import {
  GOOGLE_ISSUER,
  microsoftIssuerTenant,
  socialIdentityFromClaims,
  type SocialClaimsResult,
  type SocialClaimsRefusal,
} from "./claims";
import type { SocialProviderKey } from "./providers";

export const GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";

export function microsoftJwksUrl(tenantId: string): string {
  return `https://login.microsoftonline.com/${tenantId}/discovery/v2.0/keys`;
}

export const ID_TOKEN_ALGORITHMS = ["RS256"];
/** Mesma folga de relógio do oauth4webapi. */
const CLOCK_TOLERANCE_S = 30;

export type IdTokenRefusal =
  SocialClaimsRefusal | "signature" | "claims" | "unavailable";

export type VerifiedIdTokenResult =
  | SocialClaimsResult
  | { ok: false; reason: "signature" | "claims" | "unavailable" };

/** Devolve o conjunto de chaves de uma URL. Trocado nos testes. */
export type JwksResolver = (url: string) => JWTVerifyGetKey;

const remoteSets = new Map<string, JWTVerifyGetKey>();

/** Chaves remotas com cache por URL (o `jose` guarda e renova sozinho). */
export const remoteJwks: JwksResolver = (url) => {
  let set = remoteSets.get(url);
  if (!set) {
    set = createRemoteJWKSet(new URL(url), {
      timeoutDuration: 5_000,
      cooldownDuration: 30_000,
      cacheMaxAge: 10 * 60_000,
    });
    remoteSets.set(url, set);
  }
  return set;
};

/** Só para testes: esquece as chaves guardadas. */
export function clearRemoteJwksCache(): void {
  remoteSets.clear();
}

/** Emissor e URL das chaves esperados, a partir do token ainda não confiável. */
function expectations(
  provider: SocialProviderKey,
  unverified: JWTPayload,
): { issuers: string[]; jwksUrl: string } | { reason: "issuer" | "tenant" } {
  if (provider === "google") {
    return {
      issuers: [GOOGLE_ISSUER, "accounts.google.com"],
      jwksUrl: GOOGLE_JWKS_URL,
    };
  }
  const tid = microsoftIssuerTenant(unverified.iss);
  if (!tid) return { reason: "issuer" };
  if (unverified.tid !== tid) return { reason: "tenant" };
  return {
    issuers: [`https://login.microsoftonline.com/${tid}/v2.0`],
    jwksUrl: microsoftJwksUrl(tid),
  };
}

function refusalFor(err: unknown): "signature" | "claims" | "unavailable" {
  if (
    err instanceof errors.JWTExpired ||
    err instanceof errors.JWTClaimValidationFailed
  ) {
    return "claims";
  }
  if (
    err instanceof errors.JWKSTimeout ||
    err instanceof errors.JWKSInvalid ||
    // Resposta HTTP de erro ou JSON inválido do provedor: o `jose` lança o
    // erro genérico (sem subclasse).
    (err instanceof errors.JOSEError && err.code === "ERR_JOSE_GENERIC") ||
    // Erro de rede do próprio fetch.
    (err instanceof Error && !(err instanceof errors.JOSEError))
  ) {
    return "unavailable";
  }
  // JWSSignatureVerificationFailed, JWKSNoMatchingKey, JWSInvalid,
  // JOSEAlgNotAllowed, JWKSMultipleMatchingKeys, etc.
  return "signature";
}

/**
 * Confere a assinatura e os claims do id_token e monta a identidade a partir
 * dos claims verificados. Qualquer dúvida recusa.
 */
export async function verifiedSocialIdentity(
  provider: SocialProviderKey,
  idToken: unknown,
  clientId: string,
  jwks: JwksResolver = remoteJwks,
): Promise<VerifiedIdTokenResult> {
  if (typeof idToken !== "string" || !idToken || !clientId) {
    return { ok: false, reason: "malformed" };
  }
  let unverified: JWTPayload;
  try {
    unverified = decodeJwt(idToken);
  } catch {
    return { ok: false, reason: "malformed" };
  }
  const expected = expectations(provider, unverified);
  if ("reason" in expected) return { ok: false, reason: expected.reason };

  let payload: JWTPayload;
  try {
    ({ payload } = await jwtVerify(idToken, jwks(expected.jwksUrl), {
      algorithms: ID_TOKEN_ALGORITHMS,
      issuer: expected.issuers,
      audience: clientId,
      requiredClaims: ["sub", "iat", "exp"],
      clockTolerance: CLOCK_TOLERANCE_S,
    }));
  } catch (err) {
    return { ok: false, reason: refusalFor(err) };
  }
  // Segunda barreira com a regra de cada provedor (azp, tid, sub, e-mail).
  return socialIdentityFromClaims(provider, payload, clientId);
}
