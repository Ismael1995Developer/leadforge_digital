/**
 * Feature-076.5 — cadastro social (Google ou Microsoft), com banco.
 *
 * Caminho: tela de cadastro da 074 → `/api/auth/social/iniciar` (contexto
 * assinado) → provedor → callback grava o ticket `signup` (com o contexto) →
 * `/cadastro/social` (termos, maioridade, Turnstile) → esta camada.
 *
 * Regras (docs/features/Feature-076-login-social.md, §7.9):
 * - a CONTA SÓ NASCE COM A POSSE DO E-MAIL PROVADA: na hora, se o provedor
 *   comprova (Gmail); senão, depois do código enviado ao e-mail. Até lá não
 *   existe usuário. Isso fecha a tomada de conta antecipada (alguém criar a
 *   conta com o e-mail de outra pessoa e a própria identidade vinculada);
 * - nunca vincula conta existente por e-mail: e-mail já cadastrado não recebe
 *   código (recebe o aviso "você já tem conta"), a resposta é igual e a
 *   criação esbarra no `@unique` do e-mail;
 * - uma transação: consumo do ticket + usuário SEM SENHA (`password` NULL,
 *   `hasPassword = false`) + identidade + rascunho + aceite + indicação.
 *   Dois envios do mesmo ticket, ou dois cadastros da mesma identidade ou do
 *   mesmo e-mail, deixam UMA conta;
 * - o teste NÃO é concedido aqui: segue o caminho da 074 (`provision_trial`),
 *   que confere a política e o registro anti-repetição da 076.3 na transação
 *   da concessão, com o e-mail e a identidade desta conta. Nenhuma cobrança;
 * - produto, intenção e indicação vêm do contexto gravado no ticket, nunca do
 *   corpo da requisição;
 * - log e trilha sem e-mail, `sub`, nome, código ou token.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

import { Prisma, type PrismaClient } from "@prisma/client";

import { generateVerificationCode } from "@backend/lib/auth/email-verification-code";
import { logWarn } from "@backend/lib/observability/logger";
import { prisma } from "@backend/lib/prisma";
import { consumeSharedRateLimit } from "@backend/lib/rate-limit-store";
import { saasTransaction } from "@backend/lib/saas-billing/transaction";
import type { BirthDate } from "@backend/lib/saas-signup/age";
import { ensureAgencyClientFromSignup } from "@backend/lib/saas-signup/agency-client";
import { sendExistingAccountEmail } from "@backend/lib/saas-signup/existing-account-email";
import { createSignupAccount } from "@backend/lib/saas-signup/repository";
import { markWaitlistSignup } from "@backend/lib/saas-waitlist/admin";

import type { SocialIdentity } from "./claims";
import {
  SOCIAL_BIND_COOKIE_BASE,
  SOCIAL_TICKET_COOKIE_BASE,
  readCookieHeader,
  serializeSocialCookie,
  socialCookieName,
} from "./cookies";
import { enabledSocialProviders, type SocialProviderKey } from "./providers";
import {
  parseSocialSignupContext,
  type SocialSignupContext,
} from "./signup-context";
import { sendSocialSignupCodeEmail } from "./signup-email";
import {
  SOCIAL_TICKET_TTL_MS,
  issueSocialTicket,
  peekSocialTicket,
  socialSecretHash,
} from "./ticket";

type Env = Record<string, string | undefined>;

export const SOCIAL_SIGNUP_EXPIRED_MESSAGE =
  "O tempo para concluir o cadastro acabou. Comece de novo pelo botão do Google ou da Microsoft.";
export const SOCIAL_SIGNUP_CODE_MESSAGE =
  "Código inválido ou expirado. Confira o e-mail ou peça um novo código.";
export const SOCIAL_SIGNUP_CONFLICT_MESSAGE =
  "Já existe uma conta com este e-mail ou com esta conta do provedor. Entre pela tela de login.";

/** Tentativas de código por ticket (somando os reenvios). */
export const SOCIAL_SIGNUP_CODE_MAX_ATTEMPTS = 5;
/** Envios de código por ticket (o primeiro + 2 reenvios). */
export const SOCIAL_SIGNUP_CODE_MAX_SENDS = 3;

const TICKET_SELECT = {
  id: true,
  tokenHash: true,
  provider: true,
  issuer: true,
  subject: true,
  email: true,
  emailOwnershipProven: true,
  name: true,
  signupContext: true,
  signupEmail: true,
  codeHash: true,
  createdAt: true,
  expiresAt: true,
} as const;

export interface SocialSignupTicket {
  id: string;
  tokenHash: string;
  provider: SocialProviderKey;
  issuer: string;
  subject: string;
  email: string | null;
  emailOwnershipProven: boolean;
  name: string | null;
  signupEmail: string | null;
  /** Há um código valendo (o e-mail não era de conta existente). */
  codePending: boolean;
  context: SocialSignupContext;
  expiresAt: Date;
}

export type SocialSignupTicketRead =
  | { ok: true; ticket: SocialSignupTicket; binding: string }
  | { ok: false; reason: string };

function warn(action: string, reason: string) {
  void logWarn({
    scope: "auth-social",
    action,
    message: "Cadastro social recusado.",
    metadata: { reason },
  });
}

/**
 * Ticket de cadastro DESTE navegador (cookie do ticket + cookie de vínculo),
 * no prazo, sem uso, com contexto válido e provedor ainda ligado.
 */
export async function readSocialSignupTicket(input: {
  cookieHeader: string | null;
  now?: Date;
  env?: Env;
  db?: PrismaClient;
}): Promise<SocialSignupTicketRead> {
  const db = input.db ?? prisma;
  const env = input.env ?? process.env;
  const binding = readCookieHeader(
    input.cookieHeader,
    socialCookieName(SOCIAL_BIND_COOKIE_BASE, env),
  );
  const peek = await peekSocialTicket(db, {
    token: readCookieHeader(
      input.cookieHeader,
      socialCookieName(SOCIAL_TICKET_COOKIE_BASE, env),
    ),
    browserBinding: binding,
    purpose: "signup",
    now: input.now,
  });
  if (!peek.ok || !binding) {
    return { ok: false, reason: `ticket_${peek.ok ? "binding" : peek.reason}` };
  }
  const row = await db.socialAuthTicket.findUnique({
    where: { tokenHash: peek.ticket.tokenHash },
    select: TICKET_SELECT,
  });
  if (!row) return { ok: false, reason: "ticket_unknown" };
  const context = parseSocialSignupContext(row.signupContext);
  if (!context) return { ok: false, reason: "context" };
  if (
    !enabledSocialProviders(env).some((p) => p.definition.key === row.provider)
  ) {
    return { ok: false, reason: "provider_disabled" };
  }
  return {
    ok: true,
    binding,
    ticket: {
      id: row.id,
      tokenHash: row.tokenHash,
      provider: row.provider as SocialProviderKey,
      issuer: row.issuer,
      subject: row.subject,
      email: row.email,
      emailOwnershipProven: row.emailOwnershipProven,
      name: row.name,
      signupEmail: row.signupEmail,
      codePending: row.codeHash !== null,
      context,
      expiresAt: row.expiresAt,
    },
  };
}

/** A posse do e-mail já está provada pelo provedor (só Gmail, §5.3). */
export function signupEmailProvenByProvider(
  ticket: SocialSignupTicket,
  email: string,
): boolean {
  return ticket.emailOwnershipProven && ticket.email === email;
}

// ------------------------------------------------------------ código -----

function codeKey(env: Env): string | null {
  const secret = env.AUTH_SECRET;
  if (!secret || secret.length < 16) return null;
  return createHmac("sha256", secret)
    .update("feature-076.5:social-signup-code")
    .digest("hex");
}

/** HMAC do código, amarrado ao ticket. `null` sem AUTH_SECRET. */
export function socialSignupCodeHash(
  ticketId: string,
  code: string,
  env: Env = process.env,
): string | null {
  const key = codeKey(env);
  if (!key) return null;
  return createHmac("sha256", key).update(`${ticketId}:${code}`).digest("hex");
}

export type SocialSignupCodeSend = "sent" | "limit" | "unavailable";

/**
 * Envia o código ao e-mail. E-mail de conta existente NÃO recebe código: o
 * ticket fica sem código válido e o dono recebe o aviso "você já tem conta"
 * (limitado a um por 6 h). A resposta é a mesma nos dois casos.
 */
export async function sendSocialSignupCode(input: {
  ticket: SocialSignupTicket;
  email: string;
  now?: Date;
  env?: Env;
  db?: PrismaClient;
}): Promise<SocialSignupCodeSend> {
  const db = input.db ?? prisma;
  const env = input.env ?? process.env;
  const now = input.now ?? new Date();
  if (!codeKey(env)) {
    warn("signup_code", "unconfigured");
    return "unavailable";
  }
  const existing = await db.user.findFirst({
    where: { email: { equals: input.email, mode: "insensitive" } },
    select: { id: true },
  });
  const code = existing ? null : generateVerificationCode();
  const claimed = await db.socialAuthTicket.updateMany({
    where: {
      id: input.ticket.id,
      purpose: "signup",
      usedAt: null,
      expiresAt: { gt: now },
      codeSends: { lt: SOCIAL_SIGNUP_CODE_MAX_SENDS },
    },
    data: {
      signupEmail: input.email,
      // Um código novo invalida o anterior.
      codeHash: code ? socialSignupCodeHash(input.ticket.id, code, env) : null,
      codeSends: { increment: 1 },
    },
  });
  if (claimed.count !== 1) {
    warn("signup_code", "send_limit");
    return "limit";
  }
  if (code) {
    if (
      !(await sendSocialSignupCodeEmail(
        input.email,
        code,
        input.ticket.context.productKey,
      ))
    ) {
      warn("signup_code", "email_failed");
    }
  } else if (
    (
      await consumeSharedRateLimit(
        `signup-existing-mail:${input.email}`,
        1,
        6 * 60 * 60 * 1000,
      )
    ).ok
  ) {
    await sendExistingAccountEmail(
      input.email,
      input.ticket.context.productKey,
    );
  }
  return "sent";
}

/**
 * Confere o código. A tentativa é contada ANTES da comparação, com um
 * `updateMany` condicional: chutes simultâneos não passam do limite.
 */
export async function verifySocialSignupCode(input: {
  ticket: SocialSignupTicket;
  code: string;
  now?: Date;
  env?: Env;
  db?: PrismaClient;
}): Promise<boolean> {
  const db = input.db ?? prisma;
  const env = input.env ?? process.env;
  const now = input.now ?? new Date();
  const code = input.code.trim();
  if (!/^\d{6}$/.test(code)) return false;
  const counted = await db.socialAuthTicket.updateMany({
    where: {
      id: input.ticket.id,
      purpose: "signup",
      usedAt: null,
      expiresAt: { gt: now },
      codeHash: { not: null },
      codeAttempts: { lt: SOCIAL_SIGNUP_CODE_MAX_ATTEMPTS },
    },
    data: { codeAttempts: { increment: 1 } },
  });
  if (counted.count !== 1) return false;
  const row = await db.socialAuthTicket.findUnique({
    where: { id: input.ticket.id },
    select: { codeHash: true },
  });
  const expected = socialSignupCodeHash(input.ticket.id, code, env);
  if (!row?.codeHash || !expected) return false;
  const a = Buffer.from(row.codeHash, "hex");
  const b = Buffer.from(expected, "hex");
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

// ------------------------------------------------------------ conta ------

export interface SocialSignupAccountInput {
  ticket: SocialSignupTicket;
  binding: string;
  /** E-mail com a posse já provada (provedor ou código). */
  email: string;
  organizationName: string;
  adult: { birthDate: BirthDate | null; declaredAt: Date };
  consent: { ipTruncated: string | null; userAgent: string | null };
  /** Feature-078: código do convênio, só o formato; revalidado na concessão. */
  agreementCode?: string | null;
  now?: Date;
  env?: Env;
}

export type SocialSignupAccountResult =
  | { ok: true; userId: string; loginTicket: string; setCookies: string[] }
  | { ok: false; reason: "ticket" | "conflict" };

class TicketTaken extends Error {}

/**
 * Cria a conta numa transação só e grava o ticket de LOGIN da 076.4 para
 * este navegador: a sessão sai do `social-ticket`, com as mesmas conferências
 * do login social (identidade vinculada, provedor ligado, 2FA, revogação).
 */
export async function createSocialSignupAccount(
  input: SocialSignupAccountInput,
): Promise<SocialSignupAccountResult> {
  const env = input.env ?? process.env;
  const now = input.now ?? new Date();
  const { ticket } = input;
  let userId: string;
  try {
    userId = await saasTransaction(prisma, async (tx) => {
      // Uso único DENTRO da transação: sem conta criada, o ticket não gasta;
      // dois envios simultâneos, só um passa daqui.
      const claimed = await tx.socialAuthTicket.updateMany({
        where: {
          id: ticket.id,
          tokenHash: ticket.tokenHash,
          purpose: "signup",
          browserBindingHash: socialSecretHash(input.binding),
          usedAt: null,
          expiresAt: { gt: now },
        },
        data: { usedAt: now },
      });
      if (claimed.count !== 1) throw new TicketTaken();
      const user = await createSignupAccount(tx, {
        organizationName: input.organizationName,
        intent: ticket.context.intent,
        email: input.email,
        passwordHash: null,
        emailVerifiedAt: now,
        name: ticket.name,
        ref: ticket.context.ref ?? undefined,
        productKey: ticket.context.productKey,
        planChoice: null,
        adult: input.adult,
        consent: input.consent,
        agreementCode: input.agreementCode ?? null,
        // Feature-076.7: origem no funil (só o nome do provedor).
        via: ticket.provider,
      });
      await tx.userIdentity.create({
        data: {
          userId: user.id,
          provider: ticket.provider,
          issuer: ticket.issuer,
          subject: ticket.subject,
          emailAtLink: ticket.email,
          emailOwnershipProven: ticket.emailOwnershipProven,
        },
      });
      return user.id;
    });
  } catch (error) {
    if (error instanceof TicketTaken) {
      warn("signup", "ticket_race");
      return { ok: false, reason: "ticket" };
    }
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      // E-mail ou identidade já cadastrados (inclusive por outro envio
      // simultâneo): nada é vinculado. O ticket deixa de valer.
      warn("signup", "conflict");
      await prisma.socialAuthTicket
        .updateMany({
          where: { id: ticket.id, usedAt: null },
          data: { usedAt: now },
        })
        .catch(() => undefined);
      return { ok: false, reason: "conflict" };
    }
    throw error;
  }

  // Efeitos secundários do cadastro com senha (055.3 e 026.2); nunca lançam.
  await markWaitlistSignup(prisma, input.email, ticket.context.productKey);
  await ensureAgencyClientFromSignup(userId).catch(() => undefined);

  const identity: SocialIdentity = {
    provider: ticket.provider,
    issuer: ticket.issuer,
    subject: ticket.subject,
    email: ticket.email,
    emailOwnershipProven: ticket.emailOwnershipProven,
    name: ticket.name,
    microsoftAccountType: null,
  };
  const loginTicket = await issueSocialTicket(prisma, {
    purpose: "login",
    userId,
    identity,
    browserBinding: input.binding,
    now,
  });
  return {
    ok: true,
    userId,
    loginTicket,
    setCookies: [
      serializeSocialCookie(
        socialCookieName(SOCIAL_TICKET_COOKIE_BASE, env),
        loginTicket,
        SOCIAL_TICKET_TTL_MS / 1000,
        env,
      ),
    ],
  };
}

// ------------------------------------------------------------- tela ------

export type SocialSignupState =
  | { status: "invalid" }
  | {
      status: "ready";
      provider: SocialProviderKey;
      /** E-mail do provedor; `null` quando ele não informou. */
      providerEmail: string | null;
      emailProven: boolean;
      name: string | null;
      /** Já há código enviado para este e-mail (a tela abre no código). */
      codeEmail: string | null;
    };

/** Para a página `/cadastro/social`. Não consome nem diz o motivo. */
export async function socialSignupState(input: {
  cookieHeader: string | null;
  now?: Date;
  env?: Env;
  db?: PrismaClient;
}): Promise<SocialSignupState> {
  const read = await readSocialSignupTicket(input);
  if (!read.ok) return { status: "invalid" };
  const t = read.ticket;
  return {
    status: "ready",
    provider: t.provider,
    providerEmail: t.email,
    emailProven: t.emailOwnershipProven && t.email !== null,
    name: t.name,
    codeEmail: t.signupEmail,
  };
}
