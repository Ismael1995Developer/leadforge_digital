import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import {
  peekRateLimit,
  rateLimit,
  resetRateLimit,
  type RateLimitResult,
} from "./rate-limit";

const MAX_KEY = 200;

function boundKey(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= MAX_KEY) return trimmed;
  return trimmed.slice(0, MAX_KEY);
}

function storeUnavailable(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const code = "code" in error ? String(error.code) : "";
  if (code === "P2021") return true;
  const meta =
    "meta" in error && error.meta && typeof error.meta === "object"
      ? (error.meta as { code?: string })
      : undefined;
  return meta?.code === "42P01";
}

async function sweepExpired(): Promise<void> {
  if (Math.random() >= 0.02) return;
  await prisma.$executeRaw`
    DELETE FROM "RateLimitBucket"
    WHERE "key" IN (
      SELECT "key" FROM "RateLimitBucket"
      WHERE "resetAt" < NOW() - INTERVAL '1 hour'
      LIMIT 100
    )
  `;
}

/**
 * Contador compartilhado. Uma linha por chave, atualizada numa única
 * sentença: o Postgres serializa o conflito. Sem Redis.
 * Se a tabela ainda não existe, cai no limite em memória para não derrubar
 * o login de um ambiente que não recebeu a migration.
 * Qualquer outro erro de banco recusa a tentativa.
 */
export async function consumeSharedRateLimit(
  key: string,
  max: number,
  windowMs: number,
): Promise<RateLimitResult> {
  const safeKey = boundKey(key);
  const ceiling = Math.max(1, Math.floor(max));
  const resetAt = new Date(Date.now() + windowMs);
  if (typeof prisma.$queryRaw !== "function") {
    return rateLimit(safeKey, ceiling, windowMs);
  }
  try {
    const rows = await prisma.$queryRaw<
      Array<{ count: number; resetAt: Date }>
    >(
      Prisma.sql`
        INSERT INTO "RateLimitBucket" ("key", "count", "resetAt")
        VALUES (${safeKey}, 1, ${resetAt})
        ON CONFLICT ("key") DO UPDATE SET
          "count" = CASE
            WHEN "RateLimitBucket"."resetAt" <= NOW() THEN 1
            ELSE CAST(
              LEAST("RateLimitBucket"."count" + 1, ${ceiling + 1}) AS INTEGER
            )
          END,
          "resetAt" = CASE
            WHEN "RateLimitBucket"."resetAt" <= NOW() THEN ${resetAt}
            ELSE "RateLimitBucket"."resetAt"
          END
        RETURNING "count", "resetAt"
      `,
    );
    void sweepExpired().catch(() => undefined);
    const row = rows[0];
    if (!row) return { ok: false, retryAfterSeconds: 60 };
    const retryAfterSeconds =
      row.count <= ceiling
        ? 0
        : Math.max(1, Math.ceil((row.resetAt.getTime() - Date.now()) / 1000));
    return { ok: row.count <= ceiling, retryAfterSeconds };
  } catch (error) {
    if (storeUnavailable(error)) return rateLimit(safeKey, ceiling, windowMs);
    return { ok: false, retryAfterSeconds: 60 };
  }
}

export async function resetSharedRateLimit(key: string): Promise<void> {
  const safeKey = boundKey(key);
  if (typeof prisma.$executeRaw !== "function") {
    resetRateLimit(safeKey);
    return;
  }
  try {
    await prisma.$executeRaw`
      DELETE FROM "RateLimitBucket" WHERE "key" = ${safeKey}
    `;
  } catch (error) {
    if (storeUnavailable(error)) resetRateLimit(safeKey);
  }
}

export async function peekSharedRateLimit(key: string): Promise<number> {
  const safeKey = boundKey(key);
  if (typeof prisma.$queryRaw !== "function") return peekRateLimit(safeKey);
  try {
    const rows = await prisma.$queryRaw<Array<{ count: number }>>`
      SELECT "count" FROM "RateLimitBucket"
      WHERE "key" = ${safeKey} AND "resetAt" > NOW()
    `;
    return rows[0]?.count ?? 0;
  } catch (error) {
    if (storeUnavailable(error)) return peekRateLimit(safeKey);
    return ceilingFallback();
  }
}

function ceilingFallback(): number {
  return Number.MAX_SAFE_INTEGER;
}
