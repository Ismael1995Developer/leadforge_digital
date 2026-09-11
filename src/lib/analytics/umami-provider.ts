/**
 * `AnalyticsProvider` para um Umami self-hosted, isolado (própria instância,
 * próprio Postgres — nunca as tabelas do Umami misturadas no schema da
 * LeadForge, ver `docs/architecture/umami-analytics.md`). Fala só com a API
 * REST pública do Umami (https://umami.is, MIT — Copyright (c) 2022 Umami
 * Software, Inc., ver THIRD_PARTY_NOTICES.md), nenhum código do Umami é
 * copiado aqui — isto é um cliente HTTP original contra o contrato de API
 * deles.
 *
 * Autenticação: self-hosted usa login usuário/senha (`POST /api/auth/login`)
 * devolvendo um token Bearer — não é uma API key estática (isso é só no
 * Umami Cloud). O token é cacheado em memória do processo e renovado sob
 * 401; nunca gravado em log nem devolvido pro cliente do navegador.
 *
 * Toda falha de rede/HTTP vira `AnalyticsProviderUnavailableError` — nunca
 * deixa vazar a URL/credencial nem o corpo cru da resposta de erro.
 */

import {
  AnalyticsProviderUnavailableError,
  type AnalyticsEventCount,
  type AnalyticsMetricRow,
  type AnalyticsMetricType,
  type AnalyticsPeriod,
  type AnalyticsProvider,
  type AnalyticsSummary,
} from "./types";
import { logWarn } from "@/lib/observability/logger";

const REQUEST_TIMEOUT_MS = 8_000;

interface UmamiConfig {
  baseUrl: string;
  username: string;
  password: string;
}

function readConfig(): UmamiConfig | null {
  const baseUrl = process.env.UMAMI_BASE_URL?.trim();
  const username = process.env.UMAMI_USERNAME?.trim();
  const password = process.env.UMAMI_PASSWORD;
  if (!baseUrl || !username || !password) return null;
  return { baseUrl: baseUrl.replace(/\/+$/, ""), username, password };
}

let cachedToken: { token: string; obtainedAt: number } | null = null;
// Token Umami não expira sozinho (JWT sem exp curto) — mesmo assim renova
// periodicamente por higiene, não só sob 401.
const TOKEN_MAX_AGE_MS = 6 * 60 * 60 * 1000; // 6h

/** Só para testes — evita que o token cacheado de um teste vaze pro
 *  próximo (sem precisar de `vi.resetModules()`, que trocaria a identidade
 *  de `AnalyticsProviderUnavailableError` e quebraria `instanceof`). */
export function __resetUmamiTokenCacheForTests(): void {
  cachedToken = null;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function login(config: UmamiConfig): Promise<string> {
  let res: Response;
  try {
    res = await fetchWithTimeout(`${config.baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: config.username,
        password: config.password,
      }),
    });
  } catch (err) {
    throw new AnalyticsProviderUnavailableError(
      "Não foi possível conectar ao Umami.",
      err,
    );
  }
  if (!res.ok) {
    throw new AnalyticsProviderUnavailableError(
      "Falha ao autenticar no Umami.",
    );
  }
  const body = (await res.json().catch(() => null)) as {
    token?: string;
  } | null;
  if (!body?.token) {
    throw new AnalyticsProviderUnavailableError(
      "Resposta de login do Umami sem token.",
    );
  }
  return body.token;
}

async function getToken(config: UmamiConfig): Promise<string> {
  const fresh =
    cachedToken && Date.now() - cachedToken.obtainedAt < TOKEN_MAX_AGE_MS;
  if (fresh) return cachedToken!.token;
  const token = await login(config);
  cachedToken = { token, obtainedAt: Date.now() };
  return token;
}

/** GET autenticado, com uma única retentativa se o token cacheado tiver
 *  expirado no lado do Umami (401 → login de novo → repete uma vez). */
async function authedGet(
  config: UmamiConfig,
  path: string,
  params: Record<string, string | number | undefined>,
): Promise<unknown> {
  const query = Object.entries(params)
    .filter(([, v]) => v !== undefined)
    .map(
      ([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`,
    )
    .join("&");
  const url = `${config.baseUrl}${path}${query ? `?${query}` : ""}`;

  const attempt = async (forceRelogin: boolean): Promise<Response> => {
    if (forceRelogin) cachedToken = null;
    const token = await getToken(config);
    return fetchWithTimeout(url, {
      headers: { Authorization: `Bearer ${token}` },
    });
  };

  let res: Response;
  try {
    res = await attempt(false);
    if (res.status === 401) {
      res = await attempt(true);
    }
  } catch (err) {
    throw new AnalyticsProviderUnavailableError(
      "Não foi possível consultar o Umami.",
      err,
    );
  }

  if (!res.ok) {
    // Nunca loga a URL completa (pode conter query com o website id — não é
    // segredo, mas mantém o log enxuto) nem o corpo de erro cru do Umami.
    void logWarn({
      scope: "analytics",
      action: "umami-request-failed",
      message: `Umami respondeu ${res.status} para ${path}`,
    });
    throw new AnalyticsProviderUnavailableError(
      `Umami respondeu com erro (${res.status}).`,
    );
  }

  try {
    return await res.json();
  } catch (err) {
    throw new AnalyticsProviderUnavailableError(
      "Resposta inválida do Umami.",
      err,
    );
  }
}

export class UmamiAnalyticsProvider implements AnalyticsProvider {
  readonly name = "umami";

  async getSummary(
    externalWebsiteId: string,
    period: AnalyticsPeriod,
  ): Promise<AnalyticsSummary> {
    const config = readConfig();
    if (!config) {
      throw new AnalyticsProviderUnavailableError(
        "Umami não configurado (UMAMI_BASE_URL/UMAMI_USERNAME/UMAMI_PASSWORD ausentes).",
      );
    }
    const raw = (await authedGet(
      config,
      `/api/websites/${encodeURIComponent(externalWebsiteId)}/stats`,
      { startAt: period.startAt, endAt: period.endAt },
    )) as Record<string, { value?: number } | undefined>;

    const val = (key: string): number => raw?.[key]?.value ?? 0;
    const visits = val("visits");
    const pageviews = val("pageviews");
    const bounces = val("bounces");
    const totaltime = val("totaltime");

    return {
      visitors: val("visitors"),
      visits,
      pageviews,
      bounceRate: visits > 0 ? (bounces / visits) * 100 : null,
      avgVisitDurationSeconds: visits > 0 ? totaltime / visits : null,
      pagesPerVisit: visits > 0 ? pageviews / visits : null,
    };
  }

  async getPageviewsSeries(
    externalWebsiteId: string,
    period: AnalyticsPeriod,
  ): Promise<{ date: string; pageviews: number; visitors: number }[]> {
    const config = readConfig();
    if (!config) {
      throw new AnalyticsProviderUnavailableError(
        "Umami não configurado (UMAMI_BASE_URL/UMAMI_USERNAME/UMAMI_PASSWORD ausentes).",
      );
    }
    const raw = (await authedGet(
      config,
      `/api/websites/${encodeURIComponent(externalWebsiteId)}/pageviews`,
      {
        startAt: period.startAt,
        endAt: period.endAt,
        unit: "day",
        timezone: "America/Sao_Paulo",
      },
    )) as {
      pageviews?: { x: string; y: number }[];
      sessions?: { x: string; y: number }[];
    };

    const sessionsByDate = new Map((raw.sessions ?? []).map((p) => [p.x, p.y]));
    return (raw.pageviews ?? []).map((p) => ({
      date: p.x,
      pageviews: p.y,
      visitors: sessionsByDate.get(p.x) ?? 0,
    }));
  }

  async getMetrics(
    externalWebsiteId: string,
    period: AnalyticsPeriod,
    type: AnalyticsMetricType,
    limit = 10,
  ): Promise<AnalyticsMetricRow[]> {
    const config = readConfig();
    if (!config) {
      throw new AnalyticsProviderUnavailableError(
        "Umami não configurado (UMAMI_BASE_URL/UMAMI_USERNAME/UMAMI_PASSWORD ausentes).",
      );
    }
    const raw = (await authedGet(
      config,
      `/api/websites/${encodeURIComponent(externalWebsiteId)}/metrics`,
      { startAt: period.startAt, endAt: period.endAt, type, limit },
    )) as { x: string; y: number }[];

    return (raw ?? []).map((row) => ({ label: row.x, value: row.y }));
  }

  async getEventCounts(
    externalWebsiteId: string,
    period: AnalyticsPeriod,
  ): Promise<AnalyticsEventCount[]> {
    const rows = await this.getMetrics(externalWebsiteId, period, "event", 50);
    return rows.map((r) => ({ eventName: r.label, count: r.value }));
  }

  async healthCheck(): Promise<boolean> {
    const config = readConfig();
    if (!config) return false;
    try {
      const res = await fetchWithTimeout(`${config.baseUrl}/api/heartbeat`, {
        method: "GET",
      });
      return res.ok;
    } catch {
      return false;
    }
  }
}
