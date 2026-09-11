/**
 * Teste unitário de `UmamiAnalyticsProvider` — fetch stubado (sem Umami
 * real), logger mockado (sem Postgres real). Cobre: config ausente, login +
 * cálculo de taxas (incl. divisão por zero), reautenticação sob 401, erro
 * HTTP sem vazar corpo de resposta, série de pageviews, eventos e
 * health-check.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/observability/logger", () => ({
  logWarn: vi.fn(async () => {}),
}));

import {
  UmamiAnalyticsProvider,
  __resetUmamiTokenCacheForTests,
} from "./umami-provider";
import { AnalyticsProviderUnavailableError } from "./types";

const PERIOD = { startAt: 0, endAt: 1000 };

function fetchMock() {
  return fetch as unknown as ReturnType<typeof vi.fn>;
}

describe("UmamiAnalyticsProvider", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
    __resetUmamiTokenCacheForTests();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("lança AnalyticsProviderUnavailableError quando UMAMI_* não está configurada", async () => {
    const provider = new UmamiAnalyticsProvider();
    await expect(provider.getSummary("site-1", PERIOD)).rejects.toBeInstanceOf(
      AnalyticsProviderUnavailableError,
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it("healthCheck nunca lança e devolve false sem config", async () => {
    const provider = new UmamiAnalyticsProvider();
    await expect(provider.healthCheck()).resolves.toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  describe("com UMAMI_BASE_URL/UMAMI_USERNAME/UMAMI_PASSWORD configurados", () => {
    beforeEach(() => {
      vi.stubEnv("UMAMI_BASE_URL", "https://umami.example.com");
      vi.stubEnv("UMAMI_USERNAME", "agency");
      vi.stubEnv("UMAMI_PASSWORD", "secret");
    });

    it("faz login e calcula bounceRate/avgVisitDurationSeconds/pagesPerVisit", async () => {
      const provider = new UmamiAnalyticsProvider();
      fetchMock()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ token: "tok-1" }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            visitors: { value: 40 },
            visits: { value: 50 },
            pageviews: { value: 120 },
            bounces: { value: 20 },
            totaltime: { value: 5000 },
          }),
        });

      const summary = await provider.getSummary("site-1", PERIOD);

      expect(summary).toEqual({
        visitors: 40,
        visits: 50,
        pageviews: 120,
        bounceRate: 40,
        avgVisitDurationSeconds: 100,
        pagesPerVisit: 2.4,
      });
      expect(fetchMock()).toHaveBeenCalledTimes(2);
      expect(fetchMock().mock.calls[0][0]).toBe(
        "https://umami.example.com/api/auth/login",
      );
      const statsCall = fetchMock().mock.calls[1];
      expect(String(statsCall[0])).toContain("/api/websites/site-1/stats");
      expect(
        (statsCall[1].headers as Record<string, string>).Authorization,
      ).toBe("Bearer tok-1");
    });

    it("visits=0 devolve taxas null em vez de dividir por zero", async () => {
      const provider = new UmamiAnalyticsProvider();
      fetchMock()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ token: "tok-1" }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            visitors: { value: 0 },
            visits: { value: 0 },
            pageviews: { value: 0 },
          }),
        });

      const summary = await provider.getSummary("site-1", PERIOD);
      expect(summary.bounceRate).toBeNull();
      expect(summary.avgVisitDurationSeconds).toBeNull();
      expect(summary.pagesPerVisit).toBeNull();
    });

    it("reautentica uma vez sob 401 e repete a chamada original", async () => {
      const provider = new UmamiAnalyticsProvider();
      fetchMock()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ token: "tok-old" }),
        })
        .mockResolvedValueOnce({
          ok: false,
          status: 401,
          json: async () => ({}),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ token: "tok-new" }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => [{ x: "/precos", y: 10 }],
        });

      const rows = await provider.getMetrics("site-1", PERIOD, "url");

      expect(rows).toEqual([{ label: "/precos", value: 10 }]);
      expect(fetchMock()).toHaveBeenCalledTimes(4);
      const finalAttemptHeaders = fetchMock().mock.calls[3][1]
        .headers as Record<string, string>;
      expect(finalAttemptHeaders.Authorization).toBe("Bearer tok-new");
    });

    it("lança AnalyticsProviderUnavailableError sem vazar corpo de erro do Umami", async () => {
      const provider = new UmamiAnalyticsProvider();
      fetchMock()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ token: "tok-1" }),
        })
        .mockResolvedValueOnce({
          ok: false,
          status: 500,
          json: async () => ({ secret: "não pode vazar isso" }),
        });

      const error = await provider
        .getMetrics("site-1", PERIOD, "referrer")
        .catch((e) => e);
      expect(error).toBeInstanceOf(AnalyticsProviderUnavailableError);
      expect(String((error as Error).message)).not.toContain("não pode vazar");
    });

    it("propaga erro de rede (timeout/offline) como AnalyticsProviderUnavailableError", async () => {
      const provider = new UmamiAnalyticsProvider();
      fetchMock().mockRejectedValueOnce(new Error("fetch failed"));

      await expect(
        provider.getSummary("site-1", PERIOD),
      ).rejects.toBeInstanceOf(AnalyticsProviderUnavailableError);
    });

    it("getPageviewsSeries junta pageviews e sessions por data (dia sem sessão vira 0)", async () => {
      const provider = new UmamiAnalyticsProvider();
      fetchMock()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ token: "tok-1" }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            pageviews: [
              { x: "2026-09-01", y: 10 },
              { x: "2026-09-02", y: 5 },
            ],
            sessions: [{ x: "2026-09-01", y: 4 }],
          }),
        });

      const series = await provider.getPageviewsSeries("site-1", PERIOD);
      expect(series).toEqual([
        { date: "2026-09-01", pageviews: 10, visitors: 4 },
        { date: "2026-09-02", pageviews: 5, visitors: 0 },
      ]);
    });

    it("getMetrics devolve [] quando o período não tem dados", async () => {
      const provider = new UmamiAnalyticsProvider();
      fetchMock()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ token: "tok-1" }),
        })
        .mockResolvedValueOnce({ ok: true, json: async () => [] });

      const rows = await provider.getMetrics("site-1", PERIOD, "utm_source");
      expect(rows).toEqual([]);
    });

    it("getEventCounts delega para getMetrics com type=event e limit=50", async () => {
      const provider = new UmamiAnalyticsProvider();
      fetchMock()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ token: "tok-1" }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => [{ x: "whatsapp_click", y: 7 }],
        });

      const events = await provider.getEventCounts("site-1", PERIOD);
      expect(events).toEqual([{ eventName: "whatsapp_click", count: 7 }]);

      const url = new URL(String(fetchMock().mock.calls[1][0]));
      expect(url.searchParams.get("type")).toBe("event");
      expect(url.searchParams.get("limit")).toBe("50");
    });

    it("healthCheck devolve true quando /api/heartbeat responde ok, sem exigir login", async () => {
      const provider = new UmamiAnalyticsProvider();
      fetchMock().mockResolvedValueOnce({ ok: true });

      await expect(provider.healthCheck()).resolves.toBe(true);
      expect(fetchMock()).toHaveBeenCalledTimes(1);
    });

    it("healthCheck nunca lança em erro de rede", async () => {
      const provider = new UmamiAnalyticsProvider();
      fetchMock().mockRejectedValueOnce(new Error("network down"));

      await expect(provider.healthCheck()).resolves.toBe(false);
    });
  });
});
