/**
 * Teste unitário de `UmamiAnalyticsProvider` — fetch stubado (sem Umami
 * real), logger mockado (sem Postgres real). Cobre: config ausente, login +
 * cálculo de taxas (incl. divisão por zero), reautenticação sob 401, erro
 * HTTP sem vazar corpo de resposta, série de pageviews, eventos e
 * health-check.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@backend/lib/observability/logger", () => ({
  logWarn: vi.fn(async () => {}),
}));

import {
  UmamiAnalyticsProvider,
  __resetUmamiTokenCacheForTests,
} from "./umami-provider";
import { AnalyticsProviderUnavailableError } from "./types";
import { logWarn } from "@backend/lib/observability/logger";

const PERIOD = { startAt: 0, endAt: 1000 };

function fetchMock() {
  return fetch as unknown as ReturnType<typeof vi.fn>;
}

describe("UmamiAnalyticsProvider", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
    vi.clearAllMocks();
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

    it("aceita o formato escalar de stats do Umami v3", async () => {
      const provider = new UmamiAnalyticsProvider();
      fetchMock()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ token: "tok-v3" }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            visitors: 4,
            visits: 5,
            pageviews: "12",
            bounces: 2,
            totaltime: "500",
          }),
        });

      await expect(provider.getSummary("site-v3", PERIOD)).resolves.toEqual({
        visitors: 4,
        visits: 5,
        pageviews: 12,
        bounceRate: 40,
        avgVisitDurationSeconds: 100,
        pagesPerVisit: 2.4,
      });
    });

    it("compartilha um único login entre consultas simultâneas", async () => {
      const provider = new UmamiAnalyticsProvider();
      fetchMock()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ token: "tok-shared" }),
        })
        .mockResolvedValue({
          ok: true,
          json: async () => ({ visitors: 0, visits: 0, pageviews: 0 }),
        });

      await Promise.all([
        provider.getSummary("site-1", PERIOD),
        provider.getSummary("site-2", PERIOD),
      ]);

      const loginCalls = fetchMock().mock.calls.filter(([url]) =>
        String(url).endsWith("/api/auth/login"),
      );
      expect(loginCalls).toHaveLength(1);
    });

    it("normaliza BASE_URL terminada em /api sem duplicar o segmento", async () => {
      vi.stubEnv("UMAMI_BASE_URL", "https://umami.example.com/api/");
      const provider = new UmamiAnalyticsProvider();
      fetchMock()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ token: "tok-1" }),
        })
        .mockResolvedValueOnce({ ok: true, json: async () => ({}) });

      await provider.testConnection("site-1");

      expect(fetchMock().mock.calls[0][0]).toBe(
        "https://umami.example.com/api/auth/login",
      );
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

    it("compartilha a renovação e não apaga token novo por causa de 401 atrasado", async () => {
      const provider = new UmamiAnalyticsProvider();
      fetchMock()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ token: "tok-old" }),
        })
        .mockResolvedValueOnce({ ok: true, json: async () => ({}) });
      await provider.testConnection("warmup");

      fetchMock().mockReset();
      let oldRequests = 0;
      let refreshLogins = 0;
      fetchMock().mockImplementation(
        async (url: string, init?: RequestInit) => {
          if (String(url).endsWith("/api/auth/login")) {
            refreshLogins += 1;
            return { ok: true, json: async () => ({ token: "tok-new" }) };
          }
          const authorization = (init?.headers as Record<string, string>)
            ?.Authorization;
          if (authorization === "Bearer tok-old") {
            oldRequests += 1;
            if (oldRequests === 3) {
              await new Promise((resolve) => setTimeout(resolve, 20));
            }
            return { ok: false, status: 401 };
          }
          return { ok: true, json: async () => ({}) };
        },
      );

      await Promise.all([
        provider.testConnection("site-1"),
        provider.testConnection("site-2"),
        provider.testConnection("site-3"),
      ]);

      expect(refreshLogins).toBe(1);
    });

    /** login → 401 → novo login → 401 de novo: o caso do "sem acesso". */
    function twoUnauthorizedThen(me: unknown) {
      const chain = fetchMock()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ token: "old" }),
        })
        .mockResolvedValueOnce({ ok: false, status: 401 })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ token: "new" }),
        })
        .mockResolvedValueOnce({ ok: false, status: 401 });
      if (me instanceof Error) chain.mockRejectedValueOnce(me);
      else chain.mockResolvedValueOnce(me);
    }

    it("para após o segundo 401; token aceito em /api/me = usuário sem acesso ao website", async () => {
      const provider = new UmamiAnalyticsProvider();
      twoUnauthorizedThen({ ok: true, status: 200 });

      const error = await provider.testConnection("site-1").catch((e) => e);

      expect(fetchMock()).toHaveBeenCalledTimes(5);
      // O diagnóstico usa o token NOVO, e só ele.
      const [meUrl, meInit] = fetchMock().mock.calls[4]!;
      expect(meUrl).toBe("https://umami.example.com/api/me");
      expect(meInit.headers).toEqual({ Authorization: "Bearer new" });
      expect(error).toMatchObject({
        code: "AUTHORIZATION",
        phase: "STATS",
        statusCode: 401,
      });
      // Diz o que conferir — e mantém "Sem acesso" que o selo do card lê.
      expect(error.message).toMatch(/^Sem acesso ao website/);
      expect(error.message).toContain("UMAMI_USERNAME");
      const logged = JSON.stringify(
        (logWarn as unknown as ReturnType<typeof vi.fn>).mock.calls,
      );
      expect(logged).not.toContain("old");
      expect(logged).not.toContain("new");
      expect(logged).not.toContain("Bearer");
    });

    it("token recusado também em /api/me = falha de autenticação, não de acesso ao site", async () => {
      const provider = new UmamiAnalyticsProvider();
      twoUnauthorizedThen({ ok: false, status: 401 });

      const error = await provider.testConnection("site-1").catch((e) => e);

      expect(error).toMatchObject({ code: "AUTHENTICATION", statusCode: 401 });
      expect(error.message).toMatch(/autentica/i);
      expect(error.message).toContain("Authorization");
    });

    it("/api/me fora do ar não troca o diagnóstico nem lança outro erro", async () => {
      const provider = new UmamiAnalyticsProvider();
      twoUnauthorizedThen(new Error("ECONNRESET"));

      const error = await provider.testConnection("site-1").catch((e) => e);

      expect(error).toBeInstanceOf(AnalyticsProviderUnavailableError);
      expect(error).toMatchObject({ code: "AUTHORIZATION", statusCode: 401 });
    });

    it("classifica 404 como website inexistente, sem confundir com autenticação", async () => {
      const provider = new UmamiAnalyticsProvider();
      fetchMock()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ token: "tok" }),
        })
        .mockResolvedValueOnce({ ok: false, status: 404 });

      const error = await provider.testConnection("missing").catch((e) => e);

      expect(error).toMatchObject({ code: "NOT_FOUND", statusCode: 404 });
      expect(error.message).toBe("Website não encontrado no Umami.");
    });

    it("login 401 registra somente fase, endpoint e status, sem credenciais", async () => {
      const provider = new UmamiAnalyticsProvider();
      fetchMock().mockResolvedValueOnce({ ok: false, status: 401 });

      const error = await provider.testConnection("site-1").catch((e) => e);

      expect(error).toMatchObject({
        code: "AUTHENTICATION",
        phase: "LOGIN",
        statusCode: 401,
      });
      const logged = JSON.stringify(
        (logWarn as unknown as ReturnType<typeof vi.fn>).mock.calls,
      );
      expect(logged).toContain("/api/auth/login");
      expect(logged).toContain("LOGIN");
      expect(logged).not.toContain("agency");
      expect(logged).not.toContain("secret");
      expect(logged).not.toContain("Bearer");
    });

    it("login 5xx é indisponibilidade, não erro de credencial", async () => {
      const provider = new UmamiAnalyticsProvider();
      fetchMock().mockResolvedValueOnce({ ok: false, status: 503 });

      const error = await provider.testConnection("site-1").catch((e) => e);

      expect(error).toMatchObject({
        code: "UNAVAILABLE",
        phase: "LOGIN",
        statusCode: 503,
      });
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

    it("traduz os nomes internos de URL e UTM para o contrato do Umami v3", async () => {
      const provider = new UmamiAnalyticsProvider();
      fetchMock()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ token: "tok-1" }),
        })
        .mockResolvedValue({ ok: true, json: async () => [] });

      await provider.getMetrics("site-1", PERIOD, "url");
      await provider.getMetrics("site-1", PERIOD, "utm_source");

      expect(
        new URL(String(fetchMock().mock.calls[1][0])).searchParams.get("type"),
      ).toBe("path");
      expect(
        new URL(String(fetchMock().mock.calls[2][0])).searchParams.get("type"),
      ).toBe("utmSource");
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
