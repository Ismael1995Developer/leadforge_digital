import { afterEach, describe, expect, it, vi } from "vitest";
import { clearTtlCache, withCache } from "./ttl-cache";

afterEach(() => {
  vi.useRealTimers();
  clearTtlCache();
});

describe("withCache (promovido na Feature-045.13)", () => {
  it("dentro da validade devolve o mesmo valor sem recalcular; depois recalcula", async () => {
    vi.useFakeTimers();
    const compute = vi.fn(async () => Math.random());
    const a = await withCache("site:x", 60_000, compute);
    expect(await withCache("site:x", 60_000, compute)).toBe(a);
    expect(compute).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_001);
    await withCache("site:x", 60_000, compute);
    expect(compute).toHaveBeenCalledTimes(2);
  });

  it("limpar por prefixo não mexe nas outras chaves", async () => {
    const compute = vi.fn(async () => 1);
    await withCache("site:a", 60_000, compute);
    await withCache("analytics:b", 60_000, compute);
    clearTtlCache("site:");
    await withCache("site:a", 60_000, compute);
    await withCache("analytics:b", 60_000, compute);
    expect(compute).toHaveBeenCalledTimes(3);
  });
});
