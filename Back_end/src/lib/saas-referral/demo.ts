/**
 * Acesso de DEMONSTRAÇÃO do LegisPro para afiliados (Feature-047.4).
 *
 * Decisões do dono: UMA conta de demonstração, compartilhada; cada afiliado
 * recebe um LINK PESSOAL com validade, revogável sem afetar os outros.
 *
 * - O token do link (32 bytes aleatórios) aparece UMA vez para o Master e só
 *   o hash (SHA-256) fica no banco. Liberar de novo revoga a liberação
 *   anterior do mesmo afiliado.
 * - Cada uso confere: liberação existe, não foi revogada, não venceu e o
 *   afiliado continua ativo. Aí assina o token de entrada do LegisPro (mesmo
 *   HMAC da Feature-030, uso único, 60 s) com a finalidade `demo`, preso ao
 *   escritório de demonstração (`LEGISPRO_DEMO_TENANT_SLUG`). No LegisPro a
 *   sessão é SOMENTE LEITURA.
 * - Nada de token nem e-mail em log.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { BadRequestError } from "@backend/lib/api-errors";
import { signLegisproSupportToken } from "@backend/lib/saas-master-access/session";

type Db = PrismaClient | Prisma.TransactionClient;

const DAY_MS = 24 * 60 * 60 * 1000;
export const DEMO_DEFAULT_DAYS = 30;
export const DEMO_MAX_DAYS = 90;
/** Vida do token de entrada no LegisPro (o mesmo do suporte do Master). */
export const DEMO_ENTRY_TTL_S = 60;

export function hashDemoToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** Formato do token do link: base64url de 32 bytes (43 caracteres). */
export function isDemoTokenShape(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
}

export interface DemoGrantResult {
  /** Mostrado UMA vez ao Master; nunca guardado em claro. */
  token: string;
  expiresAt: string;
}

export async function grantAffiliateDemo(
  db: Db,
  input: { codeId: string; actorId: string; days?: number; now?: Date },
): Promise<DemoGrantResult> {
  const now = input.now ?? new Date();
  const days = input.days ?? DEMO_DEFAULT_DAYS;
  if (!Number.isInteger(days) || days < 1 || days > DEMO_MAX_DAYS) {
    throw new BadRequestError(`A validade vai de 1 a ${DEMO_MAX_DAYS} dias.`);
  }
  const code = await db.saasReferralCode.findFirst({
    where: { id: input.codeId, kind: "AFFILIATE" },
    select: { id: true, active: true },
  });
  if (!code) throw new BadRequestError("afiliado inexistente");
  if (!code.active) {
    throw new BadRequestError(
      "Ative o afiliado antes de liberar a demonstração.",
    );
  }
  // Um link vivo por afiliado: o novo substitui o anterior.
  await db.saasAffiliateDemoGrant.updateMany({
    where: { codeId: code.id, revokedAt: null },
    data: { revokedAt: now },
  });
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + days * DAY_MS);
  await db.saasAffiliateDemoGrant.create({
    data: {
      codeId: code.id,
      tokenHash: hashDemoToken(token),
      expiresAt,
      createdById: input.actorId,
      createdAt: now,
    },
  });
  return { token, expiresAt: expiresAt.toISOString() };
}

export async function revokeAffiliateDemo(
  db: Db,
  input: { codeId: string; now?: Date },
): Promise<number> {
  const r = await db.saasAffiliateDemoGrant.updateMany({
    where: { codeId: input.codeId, revokedAt: null },
    data: { revokedAt: input.now ?? new Date() },
  });
  return r.count;
}

export type DemoEntryResult =
  | { ok: true; redirectUrl: string; codeId: string }
  | {
      ok: false;
      reason: "invalid" | "revoked" | "expired" | "inactive" | "not_configured";
    };

/**
 * Uso do link pessoal: confere a liberação e devolve a URL de entrada no
 * LegisPro (token de uso único). Nunca lança por token ruim.
 */
export async function enterAffiliateDemo(
  db: Db,
  input: {
    token: unknown;
    now?: Date;
    env?: Readonly<Record<string, string | undefined>>;
  },
): Promise<DemoEntryResult> {
  const env = input.env ?? process.env;
  const now = input.now ?? new Date();
  if (!isDemoTokenShape(input.token)) return { ok: false, reason: "invalid" };
  const grant = await db.saasAffiliateDemoGrant.findUnique({
    where: { tokenHash: hashDemoToken(input.token) },
    include: {
      code: { select: { id: true, code: true, active: true, kind: true } },
    },
  });
  if (!grant || grant.code.kind !== "AFFILIATE") {
    return { ok: false, reason: "invalid" };
  }
  if (grant.revokedAt) return { ok: false, reason: "revoked" };
  if (grant.expiresAt <= now) return { ok: false, reason: "expired" };
  if (!grant.code.active) return { ok: false, reason: "inactive" };

  const secret = env.LEGISPRO_PLATFORM_SECRET?.trim();
  const base = env.LEGISPRO_PUBLIC_URL?.trim().replace(/\/+$/, "");
  const tenantSlug = env.LEGISPRO_DEMO_TENANT_SLUG?.trim();
  if (!secret || !base || !/^https?:\/\//i.test(base) || !tenantSlug) {
    return { ok: false, reason: "not_configured" };
  }

  await db.saasAffiliateDemoGrant.update({
    where: { id: grant.id },
    data: { lastUsedAt: now, useCount: { increment: 1 } },
  });
  const iat = Math.floor(now.getTime() / 1000);
  const token = signLegisproSupportToken(
    {
      jti: randomUUID(),
      tenantSlug,
      // Quem entra: o código do afiliado (sem e-mail no token).
      masterEmail: `afiliado:${grant.code.code}`,
      iat,
      exp: iat + DEMO_ENTRY_TTL_S,
      purpose: "demo",
    },
    secret,
  );
  return {
    ok: true,
    codeId: grant.code.id,
    redirectUrl: `${base}/api/platform/demo/enter?token=${encodeURIComponent(token)}`,
  };
}
