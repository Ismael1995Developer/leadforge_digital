import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Estado do limiter é do módulo: cada teste importa uma cópia nova.
async function freshLimiter() {
  vi.resetModules();
  return import("./rate-limit");
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-12T12:00:00.000Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("rateLimit", () => {
  it("bloqueia ao passar do máximo e libera quando a janela vence", async () => {
    const { rateLimit } = await freshLimiter();
    expect(rateLimit("k", 2, 1_000).ok).toBe(true);
    expect(rateLimit("k", 2, 1_000).ok).toBe(true);
    const blocked = rateLimit("k", 2, 1_000);
    expect(blocked).toEqual({ ok: false, retryAfterSeconds: 1 });

    vi.setSystemTime(new Date("2026-10-12T12:00:01.001Z"));
    expect(rateLimit("k", 2, 1_000).ok).toBe(true);
  });

  it("descarta as janelas vencidas de chaves que nunca mais voltaram", async () => {
    const { rateLimit, rateLimitKeyCount } = await freshLimiter();
    for (let i = 0; i < 5_000; i++) rateLimit(`ip:${i}`, 1, 1_000);
    expect(rateLimitKeyCount()).toBe(5_000);

    vi.setSystemTime(new Date("2026-10-12T12:01:01.000Z"));
    rateLimit("ip:novo", 1, 1_000);
    expect(rateLimitKeyCount()).toBe(1);
  });

  it("não varre janela ainda vigente", async () => {
    const { rateLimit, peekRateLimit, rateLimitKeyCount } =
      await freshLimiter();
    rateLimit("vigente", 5, 10 * 60_000);
    for (let i = 0; i < 5_000; i++) rateLimit(`ip:${i}`, 1, 1_000);

    vi.setSystemTime(new Date("2026-10-12T12:01:01.000Z"));
    rateLimit("ip:novo", 1, 1_000);
    expect(rateLimitKeyCount()).toBe(2);
    expect(peekRateLimit("vigente")).toBe(1);
  });
});
