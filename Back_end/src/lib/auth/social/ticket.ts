/**
 * Feature-076.4 — ticket de uso único entre o callback do provedor e a sessão.
 *
 * O callback do Google ou da Microsoft NUNCA abre sessão: ele grava um ticket e
 * devolve um redirect. A sessão só nasce no `Credentials` `social-ticket`, que
 * consome o ticket uma vez (docs/features/Feature-076-login-social.md, §5.1 e
 * §7.2).
 *
 * Amarras do ticket:
 * - **finalidade** (`purpose`): o `social-ticket` só aceita `login`;
 * - **navegador**: antes de sair para o provedor, o navegador recebe um cookie
 *   de vínculo aleatório (`SOCIAL_BIND_COOKIE`). O ticket guarda o sha256 dele.
 *   Ticket levado para outro navegador (sem o mesmo cookie) não vale;
 * - **prazo**: 5 minutos no login (o banco aceita no máximo 10); 30 no
 *   cadastro (076.5), que guarda também o contexto original do cadastro;
 * - **uso único**: `updateMany` condicional (`usedAt` nulo e dentro do prazo).
 *   Duas requisições ao mesmo tempo: só uma consome.
 *
 * Só os hashes vão para o banco. O valor cru do ticket e do vínculo vive só em
 * cookie httpOnly; nunca em URL, corpo de resposta ou log. Nenhum token do
 * provedor (access, refresh, id_token) é guardado aqui nem em lugar nenhum.
 */

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { PrismaClient } from "@prisma/client";

import type { SocialIdentity } from "./claims";
import type { SocialSignupContext } from "./signup-context";

export const SOCIAL_TICKET_TTL_MS = 5 * 60 * 1000;
/**
 * Feature-076.6: a reautenticação pelo provedor cobre a ida à caixa de
 * entrada (código por e-mail em conta sem 2FA). O banco aceita até 10.
 */
export const SOCIAL_REAUTH_TICKET_TTL_MS = 10 * 60 * 1000;
/**
 * Feature-076.5: o ticket de cadastro cobre o formulário e, quando o provedor
 * não comprova o e-mail, a ida até a caixa de entrada. O banco aceita até 30.
 */
export const SOCIAL_SIGNUP_TICKET_TTL_MS = 30 * 60 * 1000;
/** Tempo para a pessoa escolher a conta no provedor e voltar. */
export const SOCIAL_BIND_TTL_MS = 15 * 60 * 1000;
/** Linhas usadas ou vencidas saem depois disto (dados pessoais mínimos). */
export const SOCIAL_TICKET_RETENTION_MS = 24 * 60 * 60 * 1000;

/**
 * `login` (076.4), `signup` (076.5), `link` e `reauth` (076.6): vincular um
 * provedor à conta da sessão, e confirmar uma ação sensível refazendo o login
 * no provedor já vinculado.
 */
export type SocialTicketPurpose = "login" | "signup" | "link" | "reauth";

const TOKEN_BYTES = 32;
/** base64url de 32 bytes = 43 caracteres. */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

export function newSocialSecret(): string {
  return randomBytes(TOKEN_BYTES).toString("base64url");
}

export function socialSecretHash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** Valor de cookie com o formato de um segredo nosso; o resto é descartado. */
export function wellFormedSocialSecret(
  value: string | null | undefined,
): value is string {
  return typeof value === "string" && TOKEN_SHAPE.test(value);
}

function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a, "hex");
  const y = Buffer.from(b, "hex");
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

type Db = Pick<PrismaClient, "socialAuthTicket">;

export interface IssueSocialTicketInput {
  purpose: SocialTicketPurpose;
  userId: string | null;
  identity: SocialIdentity;
  /** Valor cru do cookie de vínculo do navegador. */
  browserBinding: string;
  /** Feature-076.5: obrigatório no `signup`, proibido nos outros. */
  signupContext?: SocialSignupContext;
  now?: Date;
}

/** Grava o ticket e devolve o valor cru (só para o cookie). */
export async function issueSocialTicket(
  db: Db,
  input: IssueSocialTicketInput,
): Promise<string> {
  if (!wellFormedSocialSecret(input.browserBinding)) {
    throw new Error("ticket social: vínculo do navegador inválido");
  }
  const signup = input.purpose === "signup";
  if (signup !== (input.signupContext !== undefined)) {
    throw new Error("ticket social: contexto do cadastro fora da finalidade");
  }
  const now = input.now ?? new Date();
  const token = newSocialSecret();
  await db.socialAuthTicket.create({
    data: {
      tokenHash: socialSecretHash(token),
      purpose: input.purpose,
      userId: input.userId,
      provider: input.identity.provider,
      issuer: input.identity.issuer,
      subject: input.identity.subject,
      email: input.identity.email,
      emailOwnershipProven: input.identity.emailOwnershipProven,
      name: input.identity.name,
      browserBindingHash: socialSecretHash(input.browserBinding),
      createdAt: now,
      expiresAt: new Date(
        now.getTime() +
          (signup
            ? SOCIAL_SIGNUP_TICKET_TTL_MS
            : input.purpose === "reauth"
              ? SOCIAL_REAUTH_TICKET_TTL_MS
              : SOCIAL_TICKET_TTL_MS),
      ),
      ...(input.signupContext
        ? { signupContext: { ...input.signupContext } }
        : {}),
    },
  });
  return token;
}

export interface SocialTicketView {
  tokenHash: string;
  purpose: SocialTicketPurpose;
  userId: string | null;
  provider: string;
  issuer: string;
  subject: string;
  createdAt: Date;
  expiresAt: Date;
}

export type SocialTicketRefusal =
  "missing" | "unknown" | "purpose" | "browser" | "used" | "expired";

export type SocialTicketPeek =
  | { ok: true; ticket: SocialTicketView }
  | { ok: false; reason: SocialTicketRefusal };

/**
 * Confere o ticket SEM consumir: existe, é da finalidade pedida, é deste
 * navegador, não foi usado e está no prazo. Serve para a tela saber se pede o
 * código do 2FA e para o `authorize` checar tudo antes do consumo.
 */
export async function peekSocialTicket(
  db: Db,
  input: {
    token: string | null | undefined;
    browserBinding: string | null | undefined;
    purpose: SocialTicketPurpose;
    now?: Date;
  },
): Promise<SocialTicketPeek> {
  if (
    !wellFormedSocialSecret(input.token) ||
    !wellFormedSocialSecret(input.browserBinding)
  ) {
    return { ok: false, reason: "missing" };
  }
  const now = input.now ?? new Date();
  const row = await db.socialAuthTicket.findUnique({
    where: { tokenHash: socialSecretHash(input.token) },
    select: {
      tokenHash: true,
      purpose: true,
      userId: true,
      provider: true,
      issuer: true,
      subject: true,
      browserBindingHash: true,
      createdAt: true,
      expiresAt: true,
      usedAt: true,
    },
  });
  if (!row) return { ok: false, reason: "unknown" };
  if (
    !sameHash(row.browserBindingHash, socialSecretHash(input.browserBinding))
  ) {
    return { ok: false, reason: "browser" };
  }
  if (row.purpose !== input.purpose) return { ok: false, reason: "purpose" };
  if (row.usedAt) return { ok: false, reason: "used" };
  if (row.expiresAt.getTime() <= now.getTime()) {
    return { ok: false, reason: "expired" };
  }
  return {
    ok: true,
    ticket: {
      tokenHash: row.tokenHash,
      purpose: row.purpose as SocialTicketPurpose,
      userId: row.userId,
      provider: row.provider,
      issuer: row.issuer,
      subject: row.subject,
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
    },
  };
}

/**
 * Consumo atômico: marca `usedAt` só se ainda estiver livre, no prazo, com a
 * mesma finalidade e o mesmo vínculo. Devolve `true` só para quem consumiu.
 */
export async function consumeSocialTicket(
  db: Db,
  input: {
    tokenHash: string;
    browserBinding: string;
    purpose: SocialTicketPurpose;
    now?: Date;
  },
): Promise<boolean> {
  const now = input.now ?? new Date();
  const used = await db.socialAuthTicket.updateMany({
    where: {
      tokenHash: input.tokenHash,
      purpose: input.purpose,
      browserBindingHash: socialSecretHash(input.browserBinding),
      usedAt: null,
      expiresAt: { gt: now },
    },
    data: { usedAt: now },
  });
  return used.count === 1;
}

/**
 * Limpeza diária: tickets usados ou vencidos há mais de 24 h. Devolve só a
 * contagem.
 */
export async function purgeSocialTickets(
  db: Db,
  now: Date = new Date(),
): Promise<{ removidos: number }> {
  const cutoff = new Date(now.getTime() - SOCIAL_TICKET_RETENTION_MS);
  const { count } = await db.socialAuthTicket.deleteMany({
    where: { expiresAt: { lt: cutoff } },
  });
  return { removidos: count };
}
