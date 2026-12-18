/**
 * Feature-076 — decisão do login social. Módulo PURO: recebe os fatos já lidos
 * do banco e devolve o que fazer. Quem chama (076.4) grava o ticket e redireciona;
 * nada aqui abre sessão.
 *
 * Regras (docs/features/Feature-076-login-social.md, §6 e §8):
 * - nunca vincula por e-mail: e-mail igual ao de uma conta sem esta identidade
 *   vira `existing_account`, e só revela a conta se o provedor comprovou o
 *   e-mail;
 * - IA, Master, equipe da agência, conta inativa e tenant inativo são
 *   recusados com o mesmo motivo genérico para quem está do lado de fora;
 * - 2FA ativo continua exigido no login: o provedor não é segundo fator;
 * - vincular exige a intenção amarrada à sessão e reautenticação recente.
 */

import type { SocialIdentity } from "./claims";

/** Janela da reautenticação que libera vincular ou desvincular. */
export const SOCIAL_REAUTH_WINDOW_MS = 5 * 60 * 1000;

export interface SocialUserFacts {
  id: string;
  active: boolean;
  kind: "HUMAN" | "AI";
  isMasterAdmin: boolean;
  /** Vínculo ativo com o tenant da agência (equipe interna). */
  agencyMember: boolean;
  /** `false` quando o único tenant da conta está inativo. */
  tenantActive: boolean;
  twoFactorEnabled: boolean;
}

export type SocialIneligibility = "agent" | "privileged" | "inactive";

/** Motivo pelo qual a conta não usa login social, ou `null` se pode. */
export function socialIneligibility(
  user: SocialUserFacts,
): SocialIneligibility | null {
  if (user.kind !== "HUMAN") return "agent";
  if (user.isMasterAdmin || user.agencyMember) return "privileged";
  if (!user.active || !user.tenantActive) return "inactive";
  return null;
}

export interface SocialLinkIntent {
  /** Usuário da sessão que pediu o vínculo. */
  userId: string;
  /** Instante da reautenticação (senha + TOTP ou novo login no provedor). */
  reauthenticatedAt: number;
}

export interface ResolveSocialInput {
  identity: SocialIdentity;
  providerEnabled: boolean;
  /** Dono desta `(issuer, subject)`, se já vinculada. */
  linkedUser: SocialUserFacts | null;
  /** Conta com o mesmo e-mail exato, se houver e-mail. */
  emailUser: SocialUserFacts | null;
  /** Intenção de vínculo validada contra a sessão, ou `null`. */
  linkIntent: SocialLinkIntent | null;
  /** Dados do usuário da sessão, quando há intenção de vínculo. */
  sessionUser: SocialUserFacts | null;
  now: number;
}

export type SocialRefusal =
  | "provider_disabled"
  | SocialIneligibility
  | "identity_in_use"
  | "reauth_required";

export type SocialDecision =
  | { kind: "login"; userId: string; requireTwoFactor: boolean }
  | {
      kind: "signup";
      emailOwnershipProven: boolean;
      /** Sem e-mail no token: o cadastro pede e confirma por código. */
      emailMissing: boolean;
    }
  | {
      kind: "existing_account";
      /** Só diz "já existe conta" a quem provou ser dono do e-mail. */
      disclose: boolean;
    }
  | { kind: "link"; userId: string }
  | { kind: "already_linked"; userId: string }
  | { kind: "refuse"; reason: SocialRefusal };

export function isRecentReauth(
  reauthenticatedAt: number,
  now: number,
  windowMs = SOCIAL_REAUTH_WINDOW_MS,
): boolean {
  return (
    Number.isFinite(reauthenticatedAt) &&
    reauthenticatedAt <= now &&
    now - reauthenticatedAt <= windowMs
  );
}

export function resolveSocialIdentity(
  input: ResolveSocialInput,
): SocialDecision {
  const { identity, linkedUser, emailUser, linkIntent, sessionUser } = input;
  if (!input.providerEnabled) {
    return { kind: "refuse", reason: "provider_disabled" };
  }

  if (linkIntent) {
    if (!sessionUser || sessionUser.id !== linkIntent.userId) {
      return { kind: "refuse", reason: "reauth_required" };
    }
    const blocked = socialIneligibility(sessionUser);
    if (blocked) return { kind: "refuse", reason: blocked };
    if (!isRecentReauth(linkIntent.reauthenticatedAt, input.now)) {
      return { kind: "refuse", reason: "reauth_required" };
    }
    if (linkedUser) {
      return linkedUser.id === sessionUser.id
        ? { kind: "already_linked", userId: sessionUser.id }
        : { kind: "refuse", reason: "identity_in_use" };
    }
    return { kind: "link", userId: sessionUser.id };
  }

  if (linkedUser) {
    const blocked = socialIneligibility(linkedUser);
    if (blocked) return { kind: "refuse", reason: blocked };
    return {
      kind: "login",
      userId: linkedUser.id,
      requireTwoFactor: linkedUser.twoFactorEnabled,
    };
  }

  if (emailUser) {
    return {
      kind: "existing_account",
      disclose: identity.emailOwnershipProven,
    };
  }

  return {
    kind: "signup",
    emailOwnershipProven: identity.emailOwnershipProven,
    emailMissing: identity.email === null,
  };
}

/**
 * Regra do último método: remover a senha ou uma identidade só é permitido se
 * sobrar ao menos um jeito de entrar.
 */
export function canRemoveAccessMethod(input: {
  hasPassword: boolean;
  identityCount: number;
  removing: "password" | "identity";
}): boolean {
  const password = input.hasPassword ? 1 : 0;
  const identities = Math.max(0, input.identityCount);
  if (input.removing === "password" && !input.hasPassword) return false;
  if (input.removing === "identity" && identities === 0) return false;
  return password + identities - 1 >= 1;
}
