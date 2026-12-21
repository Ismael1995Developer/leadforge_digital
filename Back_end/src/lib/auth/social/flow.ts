/**
 * Feature-076.4 — login social: o que o callback do provedor e o
 * `Credentials` `social-ticket` fazem, com banco. O Auth.js só chama estas
 * funções (`Front_End/src/auth.social.ts`).
 *
 * Regras (docs/features/Feature-076-login-social.md, §5.1, §6 e §8):
 * - o callback NUNCA abre sessão: grava um ticket de login e redireciona;
 * - nada de vínculo por e-mail: e-mail igual ao de uma conta sem esta
 *   identidade só leva a uma mensagem;
 * - Master, equipe da agência, agentes de IA, conta inativa e tenant inativo
 *   são recusados no callback E de novo no consumo do ticket;
 * - 2FA ativo é exigido com a mesma regra do login com senha (dispositivo
 *   confiável e risco); o provedor não é segundo fator;
 * - a sessão sai com os mesmos claims do login com senha (papel, espaços,
 *   tenant), sem nada vindo do provedor;
 * - log e trilha sem e-mail, `sub`, nome ou token.
 */

import type { PrismaClient } from "@prisma/client";

import { prisma } from "@backend/lib/prisma";
import {
  consumeSharedRateLimit,
  peekSharedRateLimit,
  resetSharedRateLimit,
} from "@backend/lib/rate-limit-store";
import { acceptSecondFactor } from "@backend/lib/2fa/service";
import { verifyTrustToken } from "@backend/lib/2fa/trusted-device";
import { recordAccess } from "@backend/lib/monitoramento/access";
import { accessTenantForUser } from "@backend/lib/monitoramento/access-tenant";
import { recordActivity } from "@backend/lib/auditoria/repository";
import { logWarn } from "@backend/lib/observability/logger";
import { getDefaultTenantId } from "@backend/lib/tenant/default";
import { signupSessionBlocksAgencyTenant } from "@backend/lib/saas-signup/isolation";
import { adultDeclarationPending } from "@backend/lib/auth/adult-gate";
import { publicSignupEnabled } from "@backend/lib/saas-signup/access";

import type { SocialIdentity } from "./claims";
import {
  SOCIAL_ACCOUNT_COOKIE_BASE,
  SOCIAL_BIND_COOKIE_BASE,
  SOCIAL_NEXT_COOKIE_BASE,
  SOCIAL_REDIRECT,
  SOCIAL_SIGNUP_COOKIE_BASE,
  SOCIAL_TICKET_COOKIE_BASE,
  readCookieHeader,
  serializeSocialCookie,
  socialCookieName,
  socialNoticeRedirect,
} from "./cookies";
import { enabledSocialProviders } from "./providers";
import {
  resolveSocialIdentity,
  socialIneligibility,
  type SocialUserFacts,
} from "./resolve";
import { readSocialSignupContext } from "./signup-context";
import {
  SOCIAL_SIGNUP_TICKET_TTL_MS,
  SOCIAL_TICKET_TTL_MS,
  consumeSocialTicket,
  issueSocialTicket,
  peekSocialTicket,
  wellFormedSocialSecret,
} from "./ticket";

type Env = Record<string, string | undefined>;
type Db = Pick<
  PrismaClient,
  "user" | "userIdentity" | "socialAuthTicket" | "saasSignupDraft"
>;

const WINDOW_MS = 15 * 60 * 1000;

// ------------------------------------------------------------ conta ------

const ACCOUNT_SELECT = {
  id: true,
  email: true,
  name: true,
  role: true,
  spaces: true,
  whatsappSpaces: true,
  active: true,
  kind: true,
  isMasterAdmin: true,
  emailVerifiedAt: true,
  twoFactorEnabled: true,
  twoFactorSecret: true,
  twoFactorBackupCodes: true,
  adultDeclaredAt: true,
  sessionsValidFrom: true,
  tenantMemberships: {
    orderBy: { createdAt: "asc" as const },
    select: {
      tenantId: true,
      active: true,
      tenant: { select: { active: true } },
    },
  },
} as const;

type AccountRow = {
  id: string;
  email: string;
  name: string;
  role: string;
  spaces: string[];
  whatsappSpaces: string[];
  active: boolean;
  kind: "HUMAN" | "AI";
  isMasterAdmin: boolean;
  emailVerifiedAt: Date | null;
  twoFactorEnabled: boolean;
  twoFactorSecret: string | null;
  twoFactorBackupCodes: string[];
  adultDeclaredAt: Date | null;
  sessionsValidFrom: Date | null;
  tenantMemberships: {
    tenantId: string;
    active: boolean;
    tenant: { active: boolean };
  }[];
};

export interface SocialAccount {
  row: AccountRow;
  facts: SocialUserFacts;
  /** Tenant da sessão, pela mesma regra do login com senha; `null` = cadastro SaaS. */
  sessionTenantId: string | null;
}

/**
 * Conta e fatos para a decisão. "Equipe da agência" é quem cairia no tenant
 * padrão da instalação (a regra do login com senha) ou tem vínculo ativo com
 * ele: login social nunca abre sessão no tenant da agência.
 */
export async function loadSocialAccount(
  db: Db,
  userId: string,
): Promise<SocialAccount | null> {
  const row = (await db.user.findUnique({
    where: { id: userId },
    select: ACCOUNT_SELECT,
  })) as AccountRow | null;
  if (!row) return null;
  const live = row.tenantMemberships.filter((m) => m.active && m.tenant.active);
  const agencyTenant = getDefaultTenantId();
  const blocksAgency = await signupSessionBlocksAgencyTenant(row.id);
  const sessionTenantId = blocksAgency
    ? null
    : (live[0]?.tenantId ?? agencyTenant);
  return {
    row,
    sessionTenantId,
    facts: {
      id: row.id,
      active: row.active,
      kind: row.kind,
      isMasterAdmin: row.isMasterAdmin,
      agencyMember:
        sessionTenantId === agencyTenant ||
        live.some((m) => m.tenantId === agencyTenant),
      tenantActive: row.tenantMemberships.length === 0 || live.length > 0,
      twoFactorEnabled: row.twoFactorEnabled,
    },
  };
}

function warn(action: string, reason: string) {
  void logWarn({
    scope: "auth-social",
    action,
    message: "Login social recusado.",
    metadata: { reason },
  });
}

async function refuseAccount(
  account: SocialAccount,
  origin: { ip: string | null; userAgent: string | null },
) {
  // 076.8: no tenant da própria conta; cadastro SaaS sem escritório não grava
  // (antes caía no tenant da agência).
  const tenantId = await accessTenantForUser(account.row.id);
  if (!tenantId) return;
  await recordAccess({
    tenantId,
    kind: "LOGIN_FAILED",
    userId: account.row.id,
    ...origin,
  });
}

/** Limite por IP, com a mesma régua do login com senha (`auth.ts`). */
async function ipAllowed(prefix: string, loginIp: string, max: number) {
  if (loginIp === "direct") return true;
  return (await consumeSharedRateLimit(`${prefix}:${loginIp}`, max, WINDOW_MS))
    .ok;
}

// --------------------------------------------------------- callback ------

export interface SocialCallbackInput {
  /** Identidade com assinatura e claims já conferidos, ou o motivo da recusa. */
  identity:
    { ok: true; identity: SocialIdentity } | { ok: false; reason: string };
  cookieHeader: string | null;
  /** IP para limite (`trustedClientIp`). */
  loginIp: string;
  origin: { ip: string | null; userAgent: string | null };
  now?: Date;
  env?: Env;
  db?: Db;
}

export interface SocialCallbackResult {
  redirect: string;
  setCookies: string[];
}

/**
 * Decide o destino do callback do provedor. Nunca devolve sessão: no máximo
 * grava um ticket de login amarrado a este navegador.
 */
export async function handleSocialCallback(
  input: SocialCallbackInput,
): Promise<SocialCallbackResult> {
  const db = input.db ?? prisma;
  const env = input.env ?? process.env;
  const now = input.now ?? new Date();
  // Bug-047: a caminho da ponte do LegisPro, o aviso mantém o destino dela.
  const nextCookie = readCookieHeader(
    input.cookieHeader,
    socialCookieName(SOCIAL_NEXT_COOKIE_BASE, env),
  );
  const none = (redirect: string): SocialCallbackResult => ({
    redirect: socialNoticeRedirect(redirect, nextCookie),
    setCookies: [],
  });

  if (!(await ipAllowed("social-callback-ip", input.loginIp, 30))) {
    warn("callback", "rate_limited");
    return none(SOCIAL_REDIRECT.unavailable);
  }

  const binding = readCookieHeader(
    input.cookieHeader,
    socialCookieName(SOCIAL_BIND_COOKIE_BASE, env),
  );
  if (!wellFormedSocialSecret(binding)) {
    warn("callback", "browser_binding_missing");
    return none(SOCIAL_REDIRECT.expired);
  }

  // Feature-076.6: ida ao provedor pedida pela segurança da conta (vincular
  // ou reautenticar). Nunca vira login nem cadastro, mesmo com a intenção
  // inválida ou vencida.
  const account = await import("./account");
  const accountIntent = account.accountIntentFromCookies(
    input.cookieHeader,
    binding,
    now,
    env,
  );
  if (accountIntent.present) {
    return account.handleAccountIntentCallback({
      identity: input.identity,
      intent: accountIntent.intent,
      binding,
      now,
      env,
      db: db as PrismaClient,
    });
  }

  if (!input.identity.ok) {
    warn("callback", input.identity.reason);
    return none(SOCIAL_REDIRECT.unavailable);
  }
  const identity = input.identity.identity;
  if (
    !enabledSocialProviders(env).some(
      (p) => p.definition.key === identity.provider,
    )
  ) {
    warn("callback", "provider_disabled");
    return none(SOCIAL_REDIRECT.unavailable);
  }

  const linked = await db.userIdentity.findUnique({
    where: {
      issuer_subject: { issuer: identity.issuer, subject: identity.subject },
    },
    select: { userId: true },
  });
  const linkedAccount = linked
    ? await loadSocialAccount(db, linked.userId)
    : null;
  // Só para decidir a MENSAGEM: e-mail igual nunca vincula nem entra.
  const emailOwner =
    !linkedAccount && identity.email
      ? await db.user.findFirst({
          where: { email: { equals: identity.email, mode: "insensitive" } },
          select: { id: true },
        })
      : null;
  const emailAccount = emailOwner
    ? await loadSocialAccount(db, emailOwner.id)
    : null;

  const decision = resolveSocialIdentity({
    identity,
    providerEnabled: true,
    linkedUser: linkedAccount?.facts ?? null,
    emailUser: emailAccount?.facts ?? null,
    linkIntent: null,
    sessionUser: null,
    now: now.getTime(),
  });

  switch (decision.kind) {
    case "login": {
      const token = await issueSocialTicket(db, {
        purpose: "login",
        userId: decision.userId,
        identity,
        browserBinding: binding,
        now,
      });
      return {
        redirect: SOCIAL_REDIRECT.ticket,
        setCookies: [
          serializeSocialCookie(
            socialCookieName(SOCIAL_TICKET_COOKIE_BASE, env),
            token,
            SOCIAL_TICKET_TTL_MS / 1000,
            env,
          ),
        ],
      };
    }
    case "refuse":
      warn("callback", decision.reason);
      if (linkedAccount) await refuseAccount(linkedAccount, input.origin);
      return none(SOCIAL_REDIRECT.unavailable);
    case "existing_account":
    case "signup": {
      if (decision.kind === "existing_account" && decision.disclose) {
        // E-mail comprovado pelo provedor já tem conta: nunca vincula.
        return none(SOCIAL_REDIRECT.existingAccount);
      }
      // Feature-076.5: só há cadastro se ele começou numa tela de cadastro
      // (contexto assinado e preso a este navegador). Do login, nada é
      // criado. E-mail NÃO comprovado de conta existente também segue para o
      // cadastro (resposta igual à de e-mail livre): lá o código vai para a
      // caixa do e-mail e quem não é dono dela nunca chega à conta.
      const context = publicSignupEnabled()
        ? readSocialSignupContext(
            readCookieHeader(
              input.cookieHeader,
              socialCookieName(SOCIAL_SIGNUP_COOKIE_BASE, env),
            ),
            binding,
            env,
          )
        : null;
      if (!context) return none(SOCIAL_REDIRECT.noAccount);
      const token = await issueSocialTicket(db, {
        purpose: "signup",
        userId: null,
        identity,
        browserBinding: binding,
        signupContext: context,
        now,
      });
      return {
        redirect: SOCIAL_REDIRECT.signup,
        setCookies: [
          serializeSocialCookie(
            socialCookieName(SOCIAL_TICKET_COOKIE_BASE, env),
            token,
            SOCIAL_SIGNUP_TICKET_TTL_MS / 1000,
            env,
          ),
          // O vínculo precisa durar o mesmo que o ticket do cadastro.
          serializeSocialCookie(
            socialCookieName(SOCIAL_BIND_COOKIE_BASE, env),
            binding,
            SOCIAL_SIGNUP_TICKET_TTL_MS / 1000,
            env,
          ),
          // O contexto já está no banco; o cookie não serve mais.
          serializeSocialCookie(
            socialCookieName(SOCIAL_SIGNUP_COOKIE_BASE, env),
            "",
            0,
            env,
          ),
        ],
      };
    }
    default:
      // Vincular só com intenção de conta (076.6, tratada acima).
      warn("callback", "unexpected_decision");
      return none(SOCIAL_REDIRECT.unavailable);
  }
}

// ------------------------------------------------------ social-ticket ----

export interface SocialSessionUser {
  id: string;
  email: string;
  name: string;
  role: string;
  spaces: string[];
  whatsappSpaces: string[];
  tenantId?: string;
  saasSignup?: true;
  adultPending: boolean;
  stayConnected: boolean;
}

export interface SocialTicketInput {
  cookieHeader: string | null;
  /** Código do 2FA (TOTP ou backup), quando exigido. */
  code?: string;
  stayConnected?: "true" | "false";
  loginIp: string;
  origin: { ip: string | null; userAgent: string | null };
  now?: Date;
  env?: Env;
  db?: Db;
  /** Cookie de dispositivo confiável (`TRUST_COOKIE`), se houver. */
  trustToken?: string;
}

export interface SocialTicketResult {
  user: SocialSessionUser | null;
  setCookies: string[];
}

/** Precisa de código do 2FA? Mesma regra do login com senha. */
export async function socialLoginNeedsCode(
  account: SocialAccount,
  trustToken: string | undefined,
): Promise<boolean> {
  if (!account.row.twoFactorEnabled) return false;
  const trusted = trustToken
    ? verifyTrustToken(trustToken, account.row.id)
    : false;
  const risky =
    (await peekSharedRateLimit(`login:${account.row.email.toLowerCase()}`)) >=
    3;
  return !trusted || risky;
}

export type SocialTicketState =
  { status: "ready"; needsCode: boolean } | { status: "invalid" };

/**
 * Para a tela `/login/social`: o ticket deste navegador vale e precisa de
 * código? Não consome nem diz o motivo de um ticket inválido.
 */
export async function socialTicketState(input: {
  cookieHeader: string | null;
  trustToken?: string;
  now?: Date;
  env?: Env;
  db?: Db;
}): Promise<SocialTicketState> {
  const db = input.db ?? prisma;
  const env = input.env ?? process.env;
  const peek = await peekSocialTicket(db, {
    token: readCookieHeader(
      input.cookieHeader,
      socialCookieName(SOCIAL_TICKET_COOKIE_BASE, env),
    ),
    browserBinding: readCookieHeader(
      input.cookieHeader,
      socialCookieName(SOCIAL_BIND_COOKIE_BASE, env),
    ),
    purpose: "login",
    now: input.now,
  });
  if (!peek.ok || !peek.ticket.userId) return { status: "invalid" };
  const account = await loadSocialAccount(db, peek.ticket.userId);
  if (!account) return { status: "invalid" };
  return {
    status: "ready",
    needsCode: await socialLoginNeedsCode(account, input.trustToken),
  };
}

function clearFlowCookies(env: Env): string[] {
  return [
    SOCIAL_TICKET_COOKIE_BASE,
    SOCIAL_BIND_COOKIE_BASE,
    SOCIAL_NEXT_COOKIE_BASE,
    SOCIAL_SIGNUP_COOKIE_BASE,
    SOCIAL_ACCOUNT_COOKIE_BASE,
  ].map((base) =>
    serializeSocialCookie(socialCookieName(base, env), "", 0, env),
  );
}

/**
 * Consome o ticket de login deste navegador e devolve o usuário da sessão.
 * Confere TUDO de novo antes do consumo (conta, identidade ainda vinculada,
 * provedor ligado, revogação, 2FA); o consumo atômico é a última trava.
 */
export async function authorizeSocialTicket(
  input: SocialTicketInput,
): Promise<SocialTicketResult> {
  const db = input.db ?? prisma;
  const env = input.env ?? process.env;
  const now = input.now ?? new Date();
  const fail = (reason: string): SocialTicketResult => {
    warn("ticket", reason);
    return { user: null, setCookies: [] };
  };

  if (!(await ipAllowed("social-ticket-ip", input.loginIp, 20))) {
    return fail("rate_limited");
  }

  const token = readCookieHeader(
    input.cookieHeader,
    socialCookieName(SOCIAL_TICKET_COOKIE_BASE, env),
  );
  const binding = readCookieHeader(
    input.cookieHeader,
    socialCookieName(SOCIAL_BIND_COOKIE_BASE, env),
  );
  const peek = await peekSocialTicket(db, {
    token,
    browserBinding: binding,
    purpose: "login",
    now,
  });
  if (!peek.ok) return fail(`ticket_${peek.reason}`);
  const ticket = peek.ticket;
  if (!ticket.userId) return fail("ticket_without_user");

  // Tentativas por ticket: o código do 2FA não fica aberto a força bruta.
  if (
    !(
      await consumeSharedRateLimit(
        `social-ticket:${ticket.tokenHash}`,
        5,
        SOCIAL_TICKET_TTL_MS,
      )
    ).ok
  ) {
    return fail("ticket_attempts");
  }

  if (
    !enabledSocialProviders(env).some(
      (p) => p.definition.key === ticket.provider,
    )
  ) {
    return fail("provider_disabled");
  }

  const account = await loadSocialAccount(db, ticket.userId);
  if (!account) return fail("account_missing");
  const user = account.row;

  // A identidade continua ligada a esta conta (pode ter sido desvinculada).
  const identity = await db.userIdentity.findUnique({
    where: {
      issuer_subject: { issuer: ticket.issuer, subject: ticket.subject },
    },
    select: { id: true, userId: true },
  });
  if (!identity || identity.userId !== user.id) {
    return fail("identity_unlinked");
  }

  const blocked = socialIneligibility(account.facts);
  if (blocked || !user.emailVerifiedAt) {
    await refuseAccount(account, input.origin);
    return fail(blocked ?? "email_unverified");
  }
  // "Encerrar sessões" (ou troca de senha) depois do callback derruba o ticket.
  if (
    user.sessionsValidFrom &&
    user.sessionsValidFrom.getTime() > ticket.createdAt.getTime()
  ) {
    return fail("revoked");
  }

  let backupCodes: string[] | null = null;
  const loginKey = `login:${user.email.toLowerCase()}`;
  if (user.twoFactorEnabled) {
    // Mesma conta de tentativas do login com senha.
    if (!(await consumeSharedRateLimit(loginKey, 8, WINDOW_MS)).ok) {
      await refuseAccount(account, input.origin);
      return fail("rate_limited");
    }
    if (await socialLoginNeedsCode(account, input.trustToken)) {
      const code = (input.code ?? "").replace(/\s+/g, "");
      const accepted = code
        ? await acceptSecondFactor(user, code)
        : ({ ok: false } as const);
      if (!accepted.ok) {
        await refuseAccount(account, input.origin);
        return fail("second_factor");
      }
      if (accepted.backupCodes.length !== user.twoFactorBackupCodes.length) {
        backupCodes = accepted.backupCodes;
      }
    }
  }

  if (
    !binding ||
    !(await consumeSocialTicket(db, {
      tokenHash: ticket.tokenHash,
      browserBinding: binding,
      purpose: "login",
      now,
    }))
  ) {
    return fail("ticket_race");
  }

  if (user.twoFactorEnabled) await resetSharedRateLimit(loginKey);
  await db.user.update({
    where: { id: user.id },
    data: {
      lastLoginAt: now,
      ...(backupCodes ? { twoFactorBackupCodes: backupCodes } : {}),
    },
  });
  await db.userIdentity.update({
    where: { id: identity.id },
    data: { lastUsedAt: now },
  });

  const tenantId = account.sessionTenantId;
  if (tenantId) {
    await Promise.all([
      recordAccess({
        tenantId,
        kind: "LOGIN_SUCCESS",
        userId: user.id,
        ...input.origin,
      }),
      recordActivity({
        tenantId,
        userId: user.id,
        actorName: user.name,
        type: "LOGIN",
        module: "acesso",
        entity: "UserIdentity",
        entityId: identity.id,
      }),
    ]);
  }

  return {
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      spaces: user.spaces,
      whatsappSpaces: user.whatsappSpaces,
      ...(tenantId ? { tenantId } : { saasSignup: true as const }),
      adultPending: adultDeclarationPending(user),
      stayConnected: input.stayConnected !== "false",
    },
    setCookies: clearFlowCookies(env),
  };
}
