/**
 * Feature-076.6 — segurança da conta: métodos de acesso (senha e provedores),
 * vincular, desvincular e reautenticar. Docs:
 * docs/features/Feature-076-login-social.md, §7.10.
 *
 * Regras:
 * - nunca vincula por e-mail: só a identidade que a própria pessoa trouxe do
 *   provedor, com a sessão dela, depois de uma reautenticação recente;
 * - reautenticação = senha (se a conta tem) OU nova ida ao provedor já
 *   vinculado (ticket `reauth`, 10 min, uso único, deste navegador). A volta
 *   do provedor sozinha NÃO basta: o Google não comprova quando a pessoa
 *   digitou a senha. Ela vale junto com um segundo elemento — o código TOTP
 *   ou de backup (conta com 2FA) ou um código de 6 dígitos enviado ao e-mail
 *   da conta e preso ao ticket (conta sem 2FA). Com senha e 2FA ligado, o
 *   código do 2FA também é exigido;
 * - o callback do provedor nunca vincula: grava um ticket `link` preso ao
 *   usuário que pediu e a este navegador; a rota COM SESSÃO do mesmo usuário
 *   confirma e grava o vínculo numa transação com trava no usuário;
 * - desvincular nunca deixa a conta sem jeito de entrar (regra do último
 *   método), sob a mesma trava;
 * - Master, equipe da agência, agentes de IA e contas inativas não vinculam;
 * - log e trilha sem e-mail, `sub`, token ou código.
 */

import { createHmac, randomInt, timingSafeEqual } from "node:crypto";

import bcrypt from "bcryptjs";
import { Prisma, type PrismaClient } from "@prisma/client";

import { acceptSecondFactor } from "@backend/lib/2fa/service";
import { sendEmail } from "@backend/lib/email/sender";
import { recordActivity } from "@backend/lib/auditoria/repository";
import { logWarn } from "@backend/lib/observability/logger";
import { prisma } from "@backend/lib/prisma";
import { consumeSharedRateLimit } from "@backend/lib/rate-limit-store";
import { saasTransaction } from "@backend/lib/saas-billing/transaction";
import { recordLateIdentityTrialClaims } from "@backend/lib/saas-signup/trial-claim-store";
import {
  providerTrialClaim,
  trialClaimKeyringFromEnv,
} from "@backend/lib/saas-signup/trial-claim";

import {
  readSocialAccountIntent,
  type SocialAccountIntent,
} from "./account-intent";
import type { SocialIdentity } from "./claims";
import {
  SOCIAL_ACCOUNT_COOKIE_BASE,
  SOCIAL_BIND_COOKIE_BASE,
  SOCIAL_TICKET_COOKIE_BASE,
  type SocialAccountNotice,
  readCookieHeader,
  serializeSocialCookie,
  socialCookieName,
} from "./cookies";
import { loadSocialAccount } from "./flow";
import {
  enabledSocialProviders,
  SOCIAL_PROVIDERS,
  type SocialProviderKey,
} from "./providers";
import {
  canRemoveAccessMethod,
  resolveSocialIdentity,
  socialIneligibility,
} from "./resolve";
import {
  SOCIAL_REAUTH_TICKET_TTL_MS,
  SOCIAL_TICKET_TTL_MS,
  consumeSocialTicket,
  issueSocialTicket,
  peekSocialTicket,
  socialSecretHash,
} from "./ticket";

type Env = Record<string, string | undefined>;

const WINDOW_MS = 15 * 60 * 1000;

export const SOCIAL_ACCOUNT_LAST_METHOD_MESSAGE =
  "Este é o único jeito de entrar na sua conta. Defina uma senha ou vincule outro acesso antes de remover este.";
export const SOCIAL_ACCOUNT_PROOF_MESSAGE =
  "Não foi possível confirmar que é você. Confira os dados e tente de novo.";
export const SOCIAL_ACCOUNT_UNAVAILABLE_MESSAGE =
  "Não foi possível concluir agora. Tente de novo mais tarde.";
/** Tentativas do código por e-mail da reautenticação (o banco aceita até 5). */
export const REAUTH_EMAIL_CODE_MAX_ATTEMPTS = 5;
export const SOCIAL_ACCOUNT_EXPIRED_MESSAGE =
  "O tempo para concluir acabou. Comece de novo.";

function warn(action: string, reason: string) {
  void logWarn({
    scope: "auth-social-account",
    action,
    message: "Ação na segurança da conta recusada.",
    metadata: { reason },
  });
}

export function providerLabel(provider: string): string {
  return SOCIAL_PROVIDERS.find((p) => p.key === provider)?.label ?? "provedor";
}

// ------------------------------------------- código por e-mail (reauth) ----

/**
 * 6 dígitos, gerador criptográfico. Local de propósito: o gerador do código
 * de cadastro mora num módulo que alcança o CRM da agência, e esta rota é
 * liberada a tenant SaaS (test/tenant-scope.arch.test.ts).
 */
function newReauthCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

function reauthCodeKey(env: Env): string | null {
  const secret = env.AUTH_SECRET;
  if (!secret || secret.length < 16) return null;
  return createHmac("sha256", secret)
    .update("feature-076.6:account-reauth-code")
    .digest("hex");
}

/** HMAC do código, amarrado ao ticket `reauth`. `null` sem AUTH_SECRET. */
export function reauthEmailCodeHash(
  ticketId: string,
  code: string,
  env: Env = process.env,
): string | null {
  const key = reauthCodeKey(env);
  if (!key) return null;
  return createHmac("sha256", key).update(`${ticketId}:${code}`).digest("hex");
}

/** E-mail só com o código: sem link, sem dado da conta. Nunca lança. */
async function sendReauthCodeEmail(to: string, code: string): Promise<void> {
  const text = [
    `Seu código para confirmar uma mudança na segurança da sua conta: ${code}`,
    "",
    "Digite o código na tela em que você começou. Ele vale por 10 minutos e só funciona nesse navegador.",
    "",
    "Se não foi você, não digite o código em lugar nenhum e troque a senha da sua conta Google ou Microsoft.",
  ].join("\n");
  try {
    await sendEmail({
      to,
      subject: "Código de confirmação — LeadForge OS",
      html: text
        .split("\n")
        .filter(Boolean)
        .map(
          (line) => `<p>${line.replace(code, `<strong>${code}</strong>`)}</p>`,
        )
        .join(""),
      text,
      senderProfile: "NO_REPLY",
    });
  } catch {
    warn("reauth_code", "email_failed");
  }
}

/**
 * Confere o código do e-mail do ticket `reauth`. A tentativa é contada ANTES
 * da comparação, com `updateMany` condicional: chutes simultâneos não passam
 * do limite.
 */
async function verifyReauthEmailCode(
  db: PrismaClient,
  input: { tokenHash: string; code: string; now: Date; env: Env },
): Promise<boolean> {
  const code = input.code.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(code)) return false;
  const row = await db.socialAuthTicket.findUnique({
    where: { tokenHash: input.tokenHash },
    select: { id: true },
  });
  if (!row) return false;
  const counted = await db.socialAuthTicket.updateMany({
    where: {
      id: row.id,
      purpose: "reauth",
      usedAt: null,
      expiresAt: { gt: input.now },
      codeHash: { not: null },
      codeAttempts: { lt: REAUTH_EMAIL_CODE_MAX_ATTEMPTS },
    },
    data: { codeAttempts: { increment: 1 } },
  });
  if (counted.count !== 1) return false;
  const stored = await db.socialAuthTicket.findUnique({
    where: { id: row.id },
    select: { codeHash: true },
  });
  const expected = reauthEmailCodeHash(row.id, code, input.env);
  if (!stored?.codeHash || !expected) return false;
  const a = Buffer.from(stored.codeHash, "hex");
  const b = Buffer.from(expected, "hex");
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

// ------------------------------------------------------------ trilha ------

/**
 * Trilha da mudança, no tenant da sessão; sem ele, no tenant da conta pela
 * regra do login (`loadSocialAccount`). Conta de cadastro SaaS SEM tenant não
 * vai para o tenant da agência (a equipe interna não vê conta de cliente):
 * grava em `AccountSecurityEvent`, que não tem tenant. Sem e-mail nem
 * identidade crua. Falha da trilha não desfaz a mudança já gravada.
 */
/** Tipos que a segurança da conta grava (o banco confere a mesma lista). */
export type AccountAuditType =
  | "PASSWORD_SET"
  | "PASSWORD_CHANGED"
  | "IDENTITY_LINKED"
  | "IDENTITY_UNLINKED"
  | "TWO_FACTOR_DISABLED";

export async function auditAccountChange(input: {
  userId: string;
  actorName: string | null;
  sessionTenantId: string | null;
  type: AccountAuditType;
  entity: "User" | "UserIdentity";
  entityId: string;
}): Promise<void> {
  const tenantId =
    input.sessionTenantId ??
    (await loadSocialAccount(prisma, input.userId))?.sessionTenantId ??
    null;
  if (!tenantId) {
    try {
      await prisma.accountSecurityEvent.create({
        data: {
          userId: input.userId,
          type: input.type,
          entity: input.entity,
          entityId: input.entityId,
        },
      });
    } catch {
      warn("audit", "account_event_failed");
    }
    return;
  }
  await recordActivity({
    tenantId,
    userId: input.userId,
    actorName: input.actorName,
    type: input.type,
    module: "acesso",
    entity: input.entity,
    entityId: input.entityId,
  });
}

// ------------------------------------------------------------- lista ------

export interface AccessMethodIdentity {
  id: string;
  provider: SocialProviderKey;
  label: string;
  email: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  /** Remover deixaria a conta com algum jeito de entrar? */
  removable: boolean;
  /** Provedor ligado agora: dá para reautenticar por ele. */
  providerEnabled: boolean;
}

export interface AccessMethodsView {
  email: string;
  hasPassword: boolean;
  twoFactorEnabled: boolean;
  /** Conta que pode usar provedor externo (não é Master, agência, IA). */
  eligible: boolean;
  identities: AccessMethodIdentity[];
  /** Provedores ligados e ainda não vinculados (só estes têm botão). */
  linkable: { provider: SocialProviderKey; label: string }[];
  /** Vínculo pendente de confirmação NESTE navegador, se houver. */
  pendingLink: {
    provider: SocialProviderKey;
    label: string;
    email: string | null;
  } | null;
  /** Reautenticação pelo provedor válida neste navegador. */
  reauthenticated: boolean;
  /**
   * Que código a confirmação pede junto da volta do provedor: `totp` (conta
   * com 2FA: o autenticador é o segundo fator) ou `email` (código enviado ao
   * e-mail da conta). O código por e-mail **não** é segundo fator
   * independente: prova o acesso à caixa de e-mail, e numa conta Gmail a
   * caixa e o login pelo Google são a mesma conta Google (076.8).
   */
  reauthCode: "totp" | "email";
}

function cookieValues(cookieHeader: string | null, env: Env) {
  return {
    token: readCookieHeader(
      cookieHeader,
      socialCookieName(SOCIAL_TICKET_COOKIE_BASE, env),
    ),
    binding: readCookieHeader(
      cookieHeader,
      socialCookieName(SOCIAL_BIND_COOKIE_BASE, env),
    ),
  };
}

export async function loadAccessMethods(input: {
  userId: string;
  cookieHeader?: string | null;
  now?: Date;
  env?: Env;
  db?: PrismaClient;
}): Promise<AccessMethodsView | null> {
  const db = input.db ?? prisma;
  const env = input.env ?? process.env;
  const account = await loadSocialAccount(db, input.userId);
  if (!account) return null;
  const user = await db.user.findUnique({
    where: { id: input.userId },
    select: {
      hasPassword: true,
      identities: {
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          provider: true,
          emailAtLink: true,
          createdAt: true,
          lastUsedAt: true,
        },
      },
    },
  });
  if (!user) return null;
  const enabled = new Set(
    enabledSocialProviders(env).map((p) => p.definition.key),
  );
  const eligible = socialIneligibility(account.facts) === null;
  const linked = new Set(user.identities.map((i) => i.provider));

  let pendingLink: AccessMethodsView["pendingLink"] = null;
  let reauthenticated = false;
  const { token, binding } = cookieValues(input.cookieHeader ?? null, env);
  if (token && binding) {
    for (const purpose of ["link", "reauth"] as const) {
      const peek = await peekSocialTicket(db, {
        token,
        browserBinding: binding,
        purpose,
        now: input.now,
      });
      if (!peek.ok || peek.ticket.userId !== input.userId) continue;
      if (purpose === "reauth") {
        reauthenticated = true;
        continue;
      }
      const row = await db.socialAuthTicket.findUnique({
        where: { tokenHash: peek.ticket.tokenHash },
        select: { email: true },
      });
      pendingLink = {
        provider: peek.ticket.provider as SocialProviderKey,
        label: providerLabel(peek.ticket.provider),
        email: row?.email ?? null,
      };
    }
  }

  return {
    email: account.row.email,
    hasPassword: user.hasPassword,
    twoFactorEnabled: account.row.twoFactorEnabled,
    eligible,
    identities: user.identities.map((i) => ({
      id: i.id,
      provider: i.provider as SocialProviderKey,
      label: providerLabel(i.provider),
      email: i.emailAtLink,
      createdAt: i.createdAt.toISOString(),
      lastUsedAt: i.lastUsedAt?.toISOString() ?? null,
      removable: canRemoveAccessMethod({
        hasPassword: user.hasPassword,
        identityCount: user.identities.length,
        removing: "identity",
      }),
      providerEnabled: enabled.has(i.provider as SocialProviderKey),
    })),
    linkable: eligible
      ? SOCIAL_PROVIDERS.filter(
          (p) => enabled.has(p.key) && !linked.has(p.key),
        ).map((p) => ({ provider: p.key, label: p.label }))
      : [],
    pendingLink,
    reauthenticated,
    reauthCode: account.row.twoFactorEnabled ? "totp" : "email",
  };
}

// ------------------------------------------------------ reautenticação ----

export type AccountProofResult =
  | {
      ok: true;
      via: "password" | "provider";
      /** Lista nova de códigos de backup, se um foi gasto (gravar junto). */
      backupCodes: string[] | null;
    }
  | { ok: false; status: 400 | 429; error: string };

/**
 * Reautenticação recente para uma ação sensível da própria conta: senha (se a
 * conta tem) ou o ticket `reauth` deste navegador; e, com 2FA ligado, o código.
 * O ticket `reauth` é consumido aqui (uso único) só depois de tudo conferir.
 */
export async function verifyAccountProof(input: {
  userId: string;
  password?: string;
  code?: string;
  cookieHeader: string | null;
  now?: Date;
  env?: Env;
  db?: PrismaClient;
}): Promise<AccountProofResult> {
  const db = input.db ?? prisma;
  const env = input.env ?? process.env;
  const now = input.now ?? new Date();
  const refuse = (reason: string): AccountProofResult => {
    warn("proof", reason);
    return { ok: false, status: 400, error: SOCIAL_ACCOUNT_PROOF_MESSAGE };
  };

  if (
    !(
      await consumeSharedRateLimit(
        `social-account-proof:${input.userId}`,
        8,
        WINDOW_MS,
      )
    ).ok
  ) {
    return {
      ok: false,
      status: 429,
      error: "Muitas tentativas. Tente novamente mais tarde.",
    };
  }

  const user = await db.user.findUnique({
    where: { id: input.userId },
    select: {
      id: true,
      password: true,
      hasPassword: true,
      twoFactorEnabled: true,
      twoFactorSecret: true,
      twoFactorBackupCodes: true,
    },
  });
  if (!user) return refuse("account_missing");

  let via: "password" | "provider" | null = null;
  let reauthTicket: { tokenHash: string; binding: string } | null = null;
  const code = (input.code ?? "").replace(/\s+/g, "");
  const password = input.password ?? "";
  if (password) {
    // Conta só social não tem senha: nunca confere contra nada.
    if (
      user.hasPassword &&
      user.password &&
      (await bcrypt.compare(password, user.password))
    ) {
      via = "password";
    } else {
      return refuse("password");
    }
  } else {
    const { token, binding } = cookieValues(input.cookieHeader, env);
    const peek = await peekSocialTicket(db, {
      token,
      browserBinding: binding,
      purpose: "reauth",
      now,
    });
    if (!peek.ok || peek.ticket.userId !== user.id || !binding) {
      return refuse(peek.ok ? "reauth_user" : `reauth_${peek.reason}`);
    }
    if (
      !enabledSocialProviders(env).some(
        (p) => p.definition.key === peek.ticket.provider,
      )
    ) {
      return refuse("provider_disabled");
    }
    // A identidade usada para reautenticar ainda é desta conta.
    const identity = await db.userIdentity.findUnique({
      where: {
        issuer_subject: {
          issuer: peek.ticket.issuer,
          subject: peek.ticket.subject,
        },
      },
      select: { userId: true },
    });
    if (identity?.userId !== user.id) return refuse("identity_unlinked");
    via = "provider";
    reauthTicket = { tokenHash: peek.ticket.tokenHash, binding };
  }

  let backupCodes: string[] | null = null;
  if (user.twoFactorEnabled) {
    const accepted = await acceptSecondFactor(user, code);
    if (!accepted.ok) return refuse("second_factor");
    if (accepted.backupCodes.length !== user.twoFactorBackupCodes.length) {
      backupCodes = accepted.backupCodes;
    }
  } else if (reauthTicket) {
    // A volta do provedor não comprova login recente: sem 2FA, vale só com
    // o código que foi ao e-mail da conta, preso a este ticket.
    if (
      !(await verifyReauthEmailCode(db, {
        tokenHash: reauthTicket.tokenHash,
        code,
        now,
        env,
      }))
    ) {
      return refuse("email_code");
    }
  }

  if (
    reauthTicket &&
    !(await consumeSocialTicket(db, {
      tokenHash: reauthTicket.tokenHash,
      browserBinding: reauthTicket.binding,
      purpose: "reauth",
      now,
    }))
  ) {
    return refuse("reauth_race");
  }
  return { ok: true, via, backupCodes };
}

// ------------------------------------------------------------ callback ----

export interface AccountCallbackResult {
  redirect: string;
  setCookies: string[];
}

function accountDestination(
  intent: Pick<SocialAccountIntent, "returnTo"> | null,
  notice: SocialAccountNotice,
): string {
  return `${intent?.returnTo ?? "/flow/configuracoes"}?social=${notice}`;
}

/** Intenção de conta do cookie, conferida com o vínculo deste navegador. */
export function accountIntentFromCookies(
  cookieHeader: string | null,
  binding: string,
  now: Date,
  env: Env,
): { present: boolean; intent: SocialAccountIntent | null } {
  const raw = readCookieHeader(
    cookieHeader,
    socialCookieName(SOCIAL_ACCOUNT_COOKIE_BASE, env),
  );
  if (!raw) return { present: false, intent: null };
  return {
    present: true,
    intent: readSocialAccountIntent(raw, binding, now.getTime(), env),
  };
}

/**
 * Callback do provedor com intenção de conta. Nunca abre sessão nem vincula:
 * no máximo grava um ticket `link` ou `reauth` do usuário que pediu, preso a
 * este navegador, e devolve para a tela de segurança.
 */
export async function handleAccountIntentCallback(input: {
  identity:
    { ok: true; identity: SocialIdentity } | { ok: false; reason: string };
  intent: SocialAccountIntent | null;
  binding: string;
  now: Date;
  env: Env;
  db: PrismaClient;
}): Promise<AccountCallbackResult> {
  const { intent, env } = input;
  const clearIntent = serializeSocialCookie(
    socialCookieName(SOCIAL_ACCOUNT_COOKIE_BASE, env),
    "",
    0,
    env,
  );
  const done = (
    notice: SocialAccountNotice,
    reason?: string,
  ): AccountCallbackResult => {
    if (reason) warn("callback", reason);
    return {
      redirect: accountDestination(intent, notice),
      setCookies: [clearIntent],
    };
  };

  if (!intent) return done("expirado", "intent_invalid");
  if (!input.identity.ok) return done("indisponivel", input.identity.reason);
  const identity = input.identity.identity;
  if (identity.provider !== intent.provider) {
    return done("indisponivel", "provider_mismatch");
  }
  if (
    !enabledSocialProviders(env).some(
      (p) => p.definition.key === identity.provider,
    )
  ) {
    return done("indisponivel", "provider_disabled");
  }

  const account = await loadSocialAccount(input.db, intent.userId);
  if (!account) return done("indisponivel", "account_missing");
  const linked = await input.db.userIdentity.findUnique({
    where: {
      issuer_subject: { issuer: identity.issuer, subject: identity.subject },
    },
    select: { userId: true },
  });

  const issue = async (purpose: "link" | "reauth") => {
    const token = await issueSocialTicket(input.db, {
      purpose,
      userId: intent.userId,
      identity,
      browserBinding: input.binding,
      now: input.now,
    });
    return {
      token,
      cookie: serializeSocialCookie(
        socialCookieName(SOCIAL_TICKET_COOKIE_BASE, env),
        token,
        // O cookie dura o mesmo que o ticket (link: 5 min; reauth: 10 min).
        (purpose === "reauth"
          ? SOCIAL_REAUTH_TICKET_TTL_MS
          : SOCIAL_TICKET_TTL_MS) / 1000,
        env,
      ),
    };
  };

  if (intent.purpose === "reauth") {
    const blocked = socialIneligibility(account.facts);
    if (blocked) return done("indisponivel", blocked);
    if (linked?.userId !== intent.userId) {
      return done("indisponivel", "reauth_identity_not_linked");
    }
    if (account.row.twoFactorEnabled) {
      return {
        redirect: accountDestination(intent, "reautenticado"),
        setCookies: [clearIntent, (await issue("reauth")).cookie],
      };
    }
    // Sem 2FA: o segundo elemento é um código no e-mail da conta.
    if (!reauthCodeKey(env)) return done("indisponivel", "code_unconfigured");
    const ticket = await issue("reauth");
    const row = await input.db.socialAuthTicket.findUniqueOrThrow({
      where: { tokenHash: socialSecretHash(ticket.token) },
      select: { id: true },
    });
    const code = newReauthCode();
    await input.db.socialAuthTicket.update({
      where: { id: row.id },
      data: {
        codeHash: reauthEmailCodeHash(row.id, code, env),
        codeSends: 1,
      },
    });
    await sendReauthCodeEmail(account.row.email, code);
    return {
      redirect: accountDestination(intent, "codigo-enviado"),
      setCookies: [clearIntent, ticket.cookie],
    };
  }

  // Identidade de outra conta: recusa sem dizer de quem é.
  if (linked && linked.userId !== intent.userId) {
    return done("indisponivel", "identity_in_use");
  }
  const decision = resolveSocialIdentity({
    identity,
    providerEnabled: true,
    linkedUser: linked ? account.facts : null,
    emailUser: null,
    linkIntent: { userId: intent.userId, reauthenticatedAt: intent.iat },
    sessionUser: account.facts,
    now: input.now.getTime(),
  });
  if (decision.kind === "already_linked") return done("ja-vinculado");
  if (decision.kind !== "link") {
    return done(
      "indisponivel",
      decision.kind === "refuse" ? decision.reason : decision.kind,
    );
  }
  const sameProvider = await input.db.userIdentity.count({
    where: { userId: intent.userId, provider: identity.provider },
  });
  if (sameProvider > 0) return done("provedor-ocupado");
  return {
    redirect: accountDestination(intent, "vincular"),
    setCookies: [clearIntent, (await issue("link")).cookie],
  };
}

// ------------------------------------------------------- confirmar --------

export type ConfirmLinkResult =
  | {
      ok: true;
      identityId: string;
      provider: SocialProviderKey;
      email: string;
      actorName: string;
      sessionTenantId: string | null;
    }
  | { ok: false; status: 400 | 403 | 409 | 410 | 503; error: string };

class TicketTaken extends Error {}
class TrialRegistryUnavailable extends Error {}

/** Concessões de teste das organizações de que a pessoa é titular. */
async function ownedGrants(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<{ productId: string; createdAt: Date }[]> {
  const owned = await tx.tenantMembership.findMany({
    where: { userId, role: "owner" },
    select: { tenantId: true },
  });
  if (owned.length === 0) return [];
  return tx.saasPromotionGrant.findMany({
    where: {
      organization: { tenantId: { in: owned.map((m) => m.tenantId) } },
    },
    select: { productId: true, createdAt: true },
  });
}

/**
 * Confirma o vínculo pendente deste navegador. A sessão tem de ser do mesmo
 * usuário que pediu. Uma transação: trava o usuário, consome o ticket, grava
 * a identidade e o registro do teste da identidade nova (retenção original).
 */
export async function confirmSocialLink(input: {
  userId: string;
  cookieHeader: string | null;
  now?: Date;
  env?: Env;
  db?: PrismaClient;
}): Promise<ConfirmLinkResult> {
  const db = input.db ?? prisma;
  const env = input.env ?? process.env;
  const now = input.now ?? new Date();
  const expired = (reason: string): ConfirmLinkResult => {
    warn("confirm", reason);
    return { ok: false, status: 410, error: SOCIAL_ACCOUNT_EXPIRED_MESSAGE };
  };

  const { token, binding } = cookieValues(input.cookieHeader, env);
  const peek = await peekSocialTicket(db, {
    token,
    browserBinding: binding,
    purpose: "link",
    now,
  });
  if (!peek.ok || !binding) {
    return expired(peek.ok ? "binding" : `ticket_${peek.reason}`);
  }
  // Ticket de outro usuário (a sessão mudou no meio): nada a fazer aqui.
  if (peek.ticket.userId !== input.userId) return expired("ticket_user");
  if (
    !enabledSocialProviders(env).some(
      (p) => p.definition.key === peek.ticket.provider,
    )
  ) {
    return expired("provider_disabled");
  }
  const account = await loadSocialAccount(db, input.userId);
  if (!account || socialIneligibility(account.facts)) {
    warn("confirm", "ineligible");
    return {
      ok: false,
      status: 403,
      error: SOCIAL_ACCOUNT_UNAVAILABLE_MESSAGE,
    };
  }
  const ticketRow = await db.socialAuthTicket.findUnique({
    where: { tokenHash: peek.ticket.tokenHash },
    select: { email: true, emailOwnershipProven: true },
  });

  try {
    const identityId = await saasTransaction(db, async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${input.userId} FOR UPDATE`;
      const used = await tx.socialAuthTicket.updateMany({
        where: {
          tokenHash: peek.ticket.tokenHash,
          purpose: "link",
          userId: input.userId,
          browserBindingHash: socialSecretHash(binding),
          usedAt: null,
          expiresAt: { gt: now },
        },
        data: { usedAt: now },
      });
      if (used.count !== 1) throw new TicketTaken();
      const created = await tx.userIdentity.create({
        data: {
          userId: input.userId,
          provider: peek.ticket.provider,
          issuer: peek.ticket.issuer,
          subject: peek.ticket.subject,
          emailAtLink: ticketRow?.email ?? null,
          emailOwnershipProven: ticketRow?.emailOwnershipProven ?? false,
        },
        select: { id: true },
      });
      // Teste já concedido a esta pessoa: a identidade nova entra no registro
      // com a data e o vencimento da concessão original (§7.7).
      const grants = await ownedGrants(tx, input.userId);
      if (grants.length > 0) {
        const keyring = trialClaimKeyringFromEnv(env);
        const claim = keyring
          ? providerTrialClaim(keyring, peek.ticket.issuer, peek.ticket.subject)
          : null;
        // Falha fechada: sem registrar, o vínculo não acontece.
        if (!claim) throw new TrialRegistryUnavailable();
        await recordLateIdentityTrialClaims(tx, claim, grants, now);
      }
      return created.id;
    });
    return {
      ok: true,
      identityId,
      provider: peek.ticket.provider as SocialProviderKey,
      email: account.row.email,
      actorName: account.row.name,
      sessionTenantId: account.sessionTenantId,
    };
  } catch (error) {
    if (error instanceof TicketTaken) return expired("ticket_race");
    if (error instanceof TrialRegistryUnavailable) {
      warn("confirm", "trial_registry_unavailable");
      return {
        ok: false,
        status: 503,
        error: SOCIAL_ACCOUNT_UNAVAILABLE_MESSAGE,
      };
    }
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      // Identidade de outra conta, ou a conta já tem esse provedor (corrida).
      // O ticket deixa de valer; nada foi gravado.
      await consumeSocialTicket(db, {
        tokenHash: peek.ticket.tokenHash,
        browserBinding: binding,
        purpose: "link",
        now,
      }).catch(() => false);
      warn("confirm", "identity_conflict");
      return {
        ok: false,
        status: 409,
        error:
          "Esse acesso não pode ser vinculado a esta conta. Use outra conta do provedor.",
      };
    }
    throw error;
  }
}

// ------------------------------------------------------- desvincular ------

export type UnlinkResult =
  | {
      ok: true;
      provider: SocialProviderKey;
      email: string;
      actorName: string;
    }
  | { ok: false; status: 404 | 409; error: string };

class LastMethod extends Error {}
class NotFound extends Error {}

/**
 * Desvincula uma identidade da conta. Trava o usuário: duas remoções ao mesmo
 * tempo não deixam a conta sem método de acesso. Só a própria conta.
 */
export async function unlinkSocialIdentity(input: {
  userId: string;
  identityId: string;
  db?: PrismaClient;
}): Promise<UnlinkResult> {
  const db = input.db ?? prisma;
  try {
    return await saasTransaction(db, async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${input.userId} FOR UPDATE`;
      const user = await tx.user.findUnique({
        where: { id: input.userId },
        select: {
          email: true,
          name: true,
          hasPassword: true,
          identities: { select: { id: true, provider: true } },
        },
      });
      const target = user?.identities.find((i) => i.id === input.identityId);
      if (!user || !target) throw new NotFound();
      if (
        !canRemoveAccessMethod({
          hasPassword: user.hasPassword,
          identityCount: user.identities.length,
          removing: "identity",
        })
      ) {
        throw new LastMethod();
      }
      await tx.userIdentity.deleteMany({
        where: { id: target.id, userId: input.userId },
      });
      return {
        ok: true as const,
        provider: target.provider as SocialProviderKey,
        email: user.email,
        actorName: user.name,
      };
    });
  } catch (error) {
    if (error instanceof NotFound) {
      return { ok: false, status: 404, error: "Acesso não encontrado." };
    }
    if (error instanceof LastMethod) {
      warn("unlink", "last_method");
      return {
        ok: false,
        status: 409,
        error: SOCIAL_ACCOUNT_LAST_METHOD_MESSAGE,
      };
    }
    throw error;
  }
}
