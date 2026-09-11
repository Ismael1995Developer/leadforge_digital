import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withCache, clearAnalyticsCache } from "./cache";

describe("withCache", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    clearAnalyticsCache();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("computa uma vez e reaproveita dentro do TTL (evita bater na API de novo)", async () => {
    const compute = vi.fn(async () => "valor");
    await withCache("k1", 5_000, compute);
    await withCache("k1", 5_000, compute);
    expect(compute).toHaveBeenCalledTimes(1);
  });

  it("recomputa depois do TTL expirar", async () => {
    const compute = vi.fn(async () => "valor");
    await withCache("k1", 5_000, compute);
    vi.advanceTimersByTime(5_001);
    await withCache("k1", 5_000, compute);
    expect(compute).toHaveBeenCalledTimes(2);
  });

  it("chaves diferentes nunca compartilham cache", async () => {
    const compute = vi.fn(async () => "valor");
    await withCache("a", 5_000, compute);
    await withCache("b", 5_000, compute);
    expect(compute).toHaveBeenCalledTimes(2);
  });

  it("não deixa erro do compute virar cache (próxima chamada tenta de novo)", async () => {
    const compute = vi
      .fn()
      .mockRejectedValueOnce(new Error("Umami indisponível"))
      .mockResolvedValueOnce("valor");

    await expect(withCache("k1", 5_000, compute)).rejects.toThrow(
      "Umami indisponível",
    );
    await expect(withCache("k1", 5_000, compute)).resolves.toBe("valor");
    expect(compute).toHaveBeenCalledTimes(2);
  });
});
