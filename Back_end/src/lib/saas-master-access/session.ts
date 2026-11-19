/**
 * Acesso de suporte do Master da LeadForge às organizações SaaS (Feature-030).
 *
 * Decisões do dono (2026-11-12): o Master ESCOLHE a organização antes de
 * entrar; o modo suporte é SOMENTE LEITURA.
 *
 * - Flow: a sessão é a linha `SaasSupportSession` (60 min). O cookie
 *   `lf_support` leva `<id>.<HMAC(AUTH_SECRET)>`; o servidor confere a
 *   assinatura, a linha (dono, produto, validade, não encerrada) e que o
 *   usuário AINDA é Master ativo com 2FA. Nada do navegador escolhe o tenant.
 * - Legispro: grava a linha (trilha) e emite um token de uso único (HMAC com
 *   `LEGISPRO_PLATFORM_SECRET`, 60 s, `jti` = id da linha) que o Legispro
 *   confere em `/api/platform/support/enter`.
 * - Somente leitura: o middleware do Next recusa escrita enquanto o cookie
 *   existir (`supportWriteBlocked`); a resolução daqui só concede LEITURA de
 *   tenant pelo guard das rotas liberadas a tenant (`requireTenantAuth`).
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { prisma } from "@backend/lib/prisma";
import { readRequestCookie } from "@backend/lib/auth/request-context";
import { organizationTenantSlug } from "@backend/lib/saas-signup/organization-tenant";

export { SUPPORT_COOKIE } from "./write-guard";
import { SUPPORT_COOKIE } from "./write-guard";
export const FLOW_SUPPORT_TTL_MS = 60 * 60 * 1000;
export const LEGISPRO_TOKEN_TTL_S = 60;
export const FLOW_PRODUCT = "leadforge_flow";
export const LEGISPRO_PRODUCT = "erp_juridico";

export class SupportError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "SupportError";
  }
}

function authSecret(): string {
  const value = process.env.AUTH_SECRET;
  if (!value) throw new SupportError("Suporte indisponível.", 503);
  return value;
}

function mac(id: string): string {
  return createHmac("sha256", `${authSecret()}:support`)
    .update(id)
    .digest("base64url");
}

export function supportCookieValue(sessionId: string): string {
  return `${sessionId}.${mac(sessionId)}`;
}

/** Id da sessão se a assinatura confere; `null` em qualquer outro caso. */
export function parseSupportCookie(
  value: string | null | undefined,
): string | null {
  if (!value || value.length > 200) return null;
  const cut = value.lastIndexOf(".");
  if (cut <= 0) return null;
  const id = value.slice(0, cut);
  const sig = value.slice(cut + 1);
  if (!/^[a-z0-9]{20,40}$/.test(id)) return null;
  let expected: Buffer;
  try {
    expected = Buffer.from(mac(id));
  } catch {
    return null;
  }
  const given = Buffer.from(sig);
  return given.length === expected.length && timingSafeEqual(given, expected)
    ? id
    : null;
}

async function assertMaster(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      email: true,
      role: true,
      active: true,
      isMasterAdmin: true,
      twoFactorEnabled: true,
    },
  });
  if (
    !user?.active ||
    user.role !== "admin" ||
    !user.isMasterAdmin ||
    !user.twoFactorEnabled
  ) {
    return null;
  }
  return user;
}

const REASON_MIN = 10;

function cleanReason(reason: string): string {
  const value = reason.replace(/\s+/g, " ").trim();
  if (value.length < REASON_MIN || value.length > 300) {
    throw new SupportError(
      "Escreva o motivo do acesso (10 a 300 caracteres).",
      400,
    );
  }
  return value;
}

async function organizationOf(organizationId: string) {
  const org = await prisma.saasOrganization.findUnique({
    where: { id: organizationId },
    select: { id: true, name: true, tenantId: true },
  });
  if (!org) throw new SupportError("Organização não encontrada.", 404);
  return org;
}

/** Abre a sessão de suporte no Flow (somente leitura, 60 min). */
export async function startFlowSupport(input: {
  masterUserId: string;
  organizationId: string;
  reason: string;
  now?: Date;
}): Promise<{ sessionId: string; cookie: string; expiresAt: Date }> {
  const now = input.now ?? new Date();
  if (!(await assertMaster(input.masterUserId))) {
    throw new SupportError("Só o Master com 2FA entra como suporte.", 403);
  }
  const reason = cleanReason(input.reason);
  const org = await organizationOf(input.organizationId);
  if (!org.tenantId) {
    throw new SupportError("Esta organização ainda não foi provisionada.", 409);
  }
  const expiresAt = new Date(now.getTime() + FLOW_SUPPORT_TTL_MS);
  const row = await prisma.saasSupportSession.create({
    data: {
      masterUserId: input.masterUserId,
      organizationId: org.id,
      productKey: FLOW_PRODUCT,
      reason,
      createdAt: now,
      expiresAt,
    },
    select: { id: true },
  });
  return { sessionId: row.id, cookie: supportCookieValue(row.id), expiresAt };
}

export interface FlowSupport {
  sessionId: string;
  organizationId: string;
  organizationName: string;
  tenantId: string;
  expiresAt: Date;
}

/**
 * Sessão de suporte do Flow em vigor para ESTE usuário, ou `null`. Confere
 * cookie assinado, dono, produto, validade, encerramento e que o usuário
 * ainda é Master com 2FA. Nunca lança.
 */
export async function resolveFlowSupport(
  userId: string,
  cookieValue: string | null | undefined,
  now: Date = new Date(),
): Promise<FlowSupport | null> {
  try {
    const id = parseSupportCookie(cookieValue);
    if (!id) return null;
    const row = await prisma.saasSupportSession.findUnique({
      where: { id },
      select: {
        id: true,
        masterUserId: true,
        productKey: true,
        expiresAt: true,
        endedAt: true,
        organization: { select: { id: true, name: true, tenantId: true } },
      },
    });
    if (
      !row ||
      row.masterUserId !== userId ||
      row.productKey !== FLOW_PRODUCT ||
      row.endedAt ||
      row.expiresAt.getTime() <= now.getTime() ||
      !row.organization.tenantId
    ) {
      return null;
    }
    if (!(await assertMaster(userId))) return null;
    return {
      sessionId: row.id,
      organizationId: row.organization.id,
      organizationName: row.organization.name,
      tenantId: row.organization.tenantId,
      expiresAt: row.expiresAt,
    };
  } catch {
    return null;
  }
}

/** Mesma coisa lendo o cookie da requisição atual (Next ou Nest). */
export async function currentFlowSupport(
  userId: string,
): Promise<FlowSupport | null> {
  let cookie: string | null = null;
  try {
    cookie = await readRequestCookie(SUPPORT_COOKIE);
  } catch {
    return null;
  }
  return cookie ? resolveFlowSupport(userId, cookie) : null;
}

/** Encerra a sessão (idempotente). */
export async function endFlowSupport(
  userId: string,
  cookieValue: string | null | undefined,
  now: Date = new Date(),
): Promise<void> {
  const id = parseSupportCookie(cookieValue);
  if (!id) return;
  await prisma.saasSupportSession.updateMany({
    where: { id, masterUserId: userId, endedAt: null },
    data: { endedAt: now },
  });
}

/** Mesmo formato que o Legispro confere (`support-token.ts` de lá). */
export function signLegisproSupportToken(
  payload: {
    jti: string;
    tenantSlug: string;
    masterEmail: string;
    iat: number;
    exp: number;
    /** Feature-047.4: entrada de demonstração de afiliado (o LegisPro confere). */
    purpose?: "demo";
  },
  secret: string,
): string {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  );
  const sig = createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${sig}`;
}

/**
 * Registra a entrada e devolve a URL de entrada no Legispro (token de uso
 * único, 60 s). Sem `LEGISPRO_PLATFORM_SECRET` ou `LEGISPRO_PUBLIC_URL`, 503.
 */
export async function startLegisproSupport(input: {
  masterUserId: string;
  organizationId: string;
  reason: string;
  now?: Date;
  env?: Readonly<Record<string, string | undefined>>;
}): Promise<{ redirectUrl: string }> {
  const env = input.env ?? process.env;
  const secret = env.LEGISPRO_PLATFORM_SECRET?.trim();
  const base = env.LEGISPRO_PUBLIC_URL?.trim().replace(/\/+$/, "");
  if (!secret || !base || !/^https?:\/\//i.test(base)) {
    throw new SupportError(
      "Acesso ao Legispro não configurado (LEGISPRO_PLATFORM_SECRET e LEGISPRO_PUBLIC_URL).",
      503,
    );
  }
  const now = input.now ?? new Date();
  const master = await assertMaster(input.masterUserId);
  if (!master) {
    throw new SupportError("Só o Master com 2FA entra como suporte.", 403);
  }
  const reason = cleanReason(input.reason);
  const org = await organizationOf(input.organizationId);
  const iat = Math.floor(now.getTime() / 1000);
  const row = await prisma.saasSupportSession.create({
    data: {
      masterUserId: input.masterUserId,
      organizationId: org.id,
      productKey: LEGISPRO_PRODUCT,
      reason,
      createdAt: now,
      expiresAt: new Date((iat + LEGISPRO_TOKEN_TTL_S) * 1000),
    },
    select: { id: true },
  });
  const token = signLegisproSupportToken(
    {
      jti: row.id,
      tenantSlug: organizationTenantSlug(org.id),
      masterEmail: master.email,
      iat,
      exp: iat + LEGISPRO_TOKEN_TTL_S,
    },
    secret,
  );
  return {
    redirectUrl: `${base}/api/platform/support/enter?token=${encodeURIComponent(token)}`,
  };
}

export { supportWriteBlocked } from "./write-guard";
