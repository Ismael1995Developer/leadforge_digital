/**
 * Feature-076 — chave do registro contra teste gratuito repetido
 * (`SaasTrialClaim`). Docs: docs/features/Feature-076-login-social.md, §7.4.
 *
 * Só calcula: segredo, digest e validade. A conferência e a gravação na
 * transação da concessão são da 076.3.
 *
 * Minimização:
 * - o digest é HMAC-SHA256 com segredo do servidor (`TRIAL_CLAIM_HMAC_SECRET`).
 *   Sem o segredo, ninguém confere um e-mail contra a tabela por dicionário;
 * - o e-mail entra já canônico (`canonicalEmailForTrial`) e nunca é gravado;
 * - o digest não vai para log, trilha, tela nem resposta.
 *
 * Rotação: `TRIAL_CLAIM_HMAC_KEY_VERSION` (padrão 1) numera o segredo atual;
 * `TRIAL_CLAIM_HMAC_SECRET_PREVIOUS` é a versão anterior, conferida até as
 * linhas dela vencerem. Grava-se sempre com a atual.
 */

import { createHmac } from "node:crypto";

import { canonicalEmailForTrial } from "@backend/lib/auth/social/canonical-email";

export const TRIAL_CLAIM_RETENTION_MONTHS = 24;
const MIN_SECRET_LENGTH = 32;

export type TrialClaimKind = "email" | "provider";

export interface TrialClaimKey {
  version: number;
  secret: string;
}

export interface TrialClaimKeyring {
  current: TrialClaimKey;
  previous: TrialClaimKey | null;
}

export interface TrialClaimDigest {
  keyVersion: number;
  digest: string;
}

/** Chave para gravar (atual) e para conferir (atual e anterior). */
export interface TrialClaimLookup {
  kind: TrialClaimKind;
  write: TrialClaimDigest;
  check: TrialClaimDigest[];
}

type Env = Record<string, string | undefined>;

/**
 * Segredos do ambiente. `null` quando ausentes ou inválidos (curto, versão
 * fora do formato, anterior igual ao atual): quem chama recusa em vez de
 * gravar um digest fraco.
 */
export function trialClaimKeyringFromEnv(env: Env): TrialClaimKeyring | null {
  const secret = env.TRIAL_CLAIM_HMAC_SECRET?.trim() ?? "";
  if (secret.length < MIN_SECRET_LENGTH) return null;
  const rawVersion = env.TRIAL_CLAIM_HMAC_KEY_VERSION?.trim() || "1";
  if (!/^[1-9]\d{0,3}$/.test(rawVersion)) return null;
  const version = Number(rawVersion);

  const previousSecret = env.TRIAL_CLAIM_HMAC_SECRET_PREVIOUS?.trim() ?? "";
  if (!previousSecret) return { current: { version, secret }, previous: null };
  if (
    previousSecret.length < MIN_SECRET_LENGTH ||
    previousSecret === secret ||
    version < 2
  ) {
    return null;
  }
  return {
    current: { version, secret },
    previous: { version: version - 1, secret: previousSecret },
  };
}

function digestWith(key: TrialClaimKey, material: string): TrialClaimDigest {
  return {
    keyVersion: key.version,
    digest: createHmac("sha256", key.secret).update(material).digest("hex"),
  };
}

/**
 * Digest de um material já com prefixo próprio (`<tipo>\n…`): atual para
 * gravar, atual e anterior para conferir. Usado também pelos convênios
 * (Feature-078), com prefixos que nunca colidem com os do teste.
 */
export function keyedDigests(
  keyring: TrialClaimKeyring,
  material: string,
): { write: TrialClaimDigest; check: TrialClaimDigest[] } {
  const write = digestWith(keyring.current, material);
  const check = keyring.previous
    ? [write, digestWith(keyring.previous, material)]
    : [write];
  return { write, check };
}

function lookup(
  keyring: TrialClaimKeyring,
  kind: TrialClaimKind,
  material: string,
): TrialClaimLookup {
  return { kind, ...keyedDigests(keyring, material) };
}

/** Registro por e-mail (canônico). `null` se o e-mail não tiver forma válida. */
export function emailTrialClaim(
  keyring: TrialClaimKeyring,
  rawEmail: unknown,
): TrialClaimLookup | null {
  const canonical = canonicalEmailForTrial(rawEmail);
  // O prefixo separa os tipos: um e-mail nunca colide com uma identidade.
  return canonical ? lookup(keyring, "email", `email\n${canonical}`) : null;
}

const NO_CONTROL = /^[\x21-\x7e]{1,255}$/;

/** Registro por identidade do provedor (`issuer` normalizado + `subject`). */
export function providerTrialClaim(
  keyring: TrialClaimKeyring,
  issuer: string,
  subject: string,
): TrialClaimLookup | null {
  if (!/^https:\/\/\S+$/.test(issuer) || !NO_CONTROL.test(subject)) {
    return null;
  }
  return lookup(keyring, "provider", `provider\n${issuer}\n${subject}`);
}

/** Validade do registro: 24 meses a partir da concessão (UTC). */
export function trialClaimExpiresAt(grantedAt: Date): Date {
  const d = new Date(grantedAt.getTime());
  d.setUTCMonth(d.getUTCMonth() + TRIAL_CLAIM_RETENTION_MONTHS);
  return d;
}
