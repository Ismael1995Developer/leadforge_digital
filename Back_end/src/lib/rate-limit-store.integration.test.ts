/**
 * Contador no Postgres. Dois consumidores concorrentes compartilham a linha.
 *
 * node scripts/run-with-test-env.mjs npx vitest run Back_end/src/lib/rate-limit-store.integration.test.ts --maxWorkers=1
 */

import { randomUUID } from "crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@backend/lib/prisma";
import { peekRateLimit } from "./rate-limit";
import {
  consumeSharedRateLimit,
  peekSharedRateLimit,
  resetSharedRateLimit,
} from "./rate-limit-store";
import { requireTestDatabaseUrl } from "../../../test/guard-database";

requireTestDatabaseUrl();

const keys: string[] = [];

afterAll(async () => {
  if (keys.length === 0) return;
  await prisma.rateLimitBucket.deleteMany({ where: { key: { in: keys } } });
});

describe("limite compartilhado", () => {
  it("bloqueia acima do teto e não usa o mapa em memória", async () => {
    const key = `sec004:${randomUUID()}`;
    keys.push(key);
    expect((await consumeSharedRateLimit(key, 2, 60_000)).ok).toBe(true);
    expect((await consumeSharedRateLimit(key, 2, 60_000)).ok).toBe(true);
    const blocked = await consumeSharedRateLimit(key, 2, 60_000);
    expect(blocked.ok).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
    expect(peekRateLimit(key)).toBe(0);
    expect(await peekSharedRateLimit(key)).toBe(3);
  });

  it("doze chamadas concorrentes deixam passar só o teto", async () => {
    const key = `sec004-burst:${randomUUID()}`;
    keys.push(key);
    const results = await Promise.all(
      Array.from({ length: 12 }, () => consumeSharedRateLimit(key, 5, 60_000)),
    );
    expect(results.filter((result) => result.ok)).toHaveLength(5);
    expect(results.filter((result) => !result.ok)).toHaveLength(7);
  });

  it("janela vencida recomeça e o reset zera a chave", async () => {
    const key = `sec004-window:${randomUUID()}`;
    keys.push(key);
    expect((await consumeSharedRateLimit(key, 1, 60_000)).ok).toBe(true);
    expect((await consumeSharedRateLimit(key, 1, 60_000)).ok).toBe(false);
    await prisma.$executeRaw`
      UPDATE "RateLimitBucket"
      SET "resetAt" = NOW() - INTERVAL '1 second'
      WHERE "key" = ${key}
    `;
    expect((await consumeSharedRateLimit(key, 1, 60_000)).ok).toBe(true);
    expect(await peekSharedRateLimit(key)).toBe(1);
    await resetSharedRateLimit(key);
    expect(await peekSharedRateLimit(key)).toBe(0);
    expect((await consumeSharedRateLimit(key, 1, 60_000)).ok).toBe(true);
  });
});
