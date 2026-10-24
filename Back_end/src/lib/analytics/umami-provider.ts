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
  type AnalyticsProviderFailureCode,
  type AnalyticsProviderPhase,
  type AnalyticsSummary,
} from "./types";
import { logWarn } from "@backend/lib/observability/logger";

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
  let normalizedBaseUrl: string;
  try {
    const parsed = new URL(baseUrl);
    if (!/^https?:$/.test(parsed.protocol)) throw new Error("invalid protocol");
    normalizedBaseUrl = baseUrl.replace(/\/+$/, "").replace(/\/api$/i, "");
  } catch {
    throw new AnalyticsProviderUnavailableError(
      "Configuração do Umami inválida.",
      undefined,
      "CONFIGURATION",
    );
  }
  return { baseUrl: normalizedBaseUrl, username, password };
}

let cachedToken: { token: string; obtainedAt: number } | null = null;
let pendingLogin: Promise<string> | null = null;
// Token Umami não expira sozinho (JWT sem exp curto) — mesmo assim renova
// periodicamente por higiene, não só sob 401.
const TOKEN_MAX_AGE_MS = 6 * 60 * 60 * 1000; // 6h

/** Só para testes — evita que o token cacheado de um teste vaze pro
 *  próximo (sem precisar de `vi.resetModules()`, que trocaria a identidade
 *  de `AnalyticsProviderUnavailableError` e quebraria `instanceof`). */
export function __resetUmamiTokenCacheForTests(): void {
  cachedToken = null;
  pendingLogin = null;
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

function logProviderFailure(input: {
  endpoint: string;
  phase: AnalyticsProviderPhase;
  statusCode?: number;
}): void {
  void logWarn({
    scope: "analytics",
    action: "umami-request-failed",
    message: `Falha no Umami durante ${input.phase}.`,
    path: input.endpoint,
    method:
      input.phase === "LOGIN" || input.phase === "TOKEN_REFRESH"
        ? "POST"
        : "GET",
    statusCode: input.statusCode,
    metadata: { phase: input.phase },
  });
}

async function login(
  config: UmamiConfig,
  phase: "LOGIN" | "TOKEN_REFRESH",
): Promise<string> {
  const endpoint = "/api/auth/login";
  let res: Response;
  try {
    res = await fetchWithTimeout(`${config.baseUrl}${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: config.username,
        password: config.password,
      }),
    });
  } catch (err) {
    logProviderFailure({ endpoint, phase });
    throw new AnalyticsProviderUnavailableError(
      "Não foi possível conectar ao Umami.",
      err,
      "UNAVAILABLE",
      phase,
    );
  }
  if (!res.ok) {
    logProviderFailure({ endpoint, phase, statusCode: res.status });
    const isCredentialFailure = [400, 401, 403].includes(res.status);
    throw new AnalyticsProviderUnavailableError(
      isCredentialFailure
        ? "Falha de autenticação no Umami."
        : "Umami indisponível no momento.",
      undefined,
      isCredentialFailure ? "AUTHENTICATION" : "UNAVAILABLE",
      phase,
      res.status,
    );
  }
  const body = (await res.json().catch(() => null)) as {
    token?: string;
  } | null;
  if (!body?.token) {
    throw new AnalyticsProviderUnavailableError(
      "Resposta de login do Umami sem token.",
      undefined,
      "INVALID_RESPONSE",
      phase,
    );
  }
  return body.token;
}

async function getToken(
  config: UmamiConfig,
  phase: "LOGIN" | "TOKEN_REFRESH" = "LOGIN",
): Promise<string> {
  const fresh =
    cachedToken && Date.now() - cachedToken.obtainedAt < TOKEN_MAX_AGE_MS;
  if (fresh) return cachedToken!.token;
  if (!pendingLogin) {
    pendingLogin = login(config, phase)
      .then((token) => {
        cachedToken = { token, obtainedAt: Date.now() };
        return token;
      })
      .finally(() => {
        pendingLogin = null;
      });
  }
  return pendingLogin;
}

type HttpFailure = { code: AnalyticsProviderFailureCode; message: string };

function classifyHttpFailure(status: number): HttpFailure {
  if (status === 403) {
    return {
      code: "AUTHORIZATION",
      message: "Acesso negado ao website no Umami.",
    };
  }
  if (status === 404) {
    return { code: "NOT_FOUND", message: "Website não encontrado no Umami." };
  }
  if (status === 400) {
    return {
      code: "INVALID_REQUEST",
      message: "Requisição inválida para o Umami.",
    };
  }
  return { code: "UNAVAILABLE", message: "Umami indisponível no momento." };
}

/**
 * 401 mesmo com token recém-obtido. O Umami v3 usa o MESMO 401 para "token
 * recusado" e para "este usuário não enxerga o website" (`canViewWebsite`:
 * site inexistente nesta instância, de outro usuário, ou de uma equipe da
 * qual ele não participa — admin enxerga todos). `GET /api/me` só exige
 * token válido: separa os dois casos. Nunca lança — na dúvida, fica com o
 * diagnóstico de acesso ao website, o caso comum.
 */
async function diagnoseUnauthorized(
  config: UmamiConfig,
  token: string,
): Promise<HttpFailure> {
  try {
    const me = await fetchWithTimeout(`${config.baseUrl}/api/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (me.status === 401) {
      return {
        code: "AUTHENTICATION",
        message:
          "Falha de autenticação nas consultas: o Umami aceita o login, mas recusa o token. Confira se o proxy na frente do Umami repassa o cabeçalho Authorization.",
      };
    }
  } catch {
    /* segue com o diagnóstico de acesso ao website */
  }
  // "Sem acesso" / "autenticação" no texto: é o que o selo do card lê
  // (`getIntegrationStatusLabel`, lib/integracoes/types.ts).
  return {
    code: "AUTHORIZATION",
    message:
      "Sem acesso ao website: o usuário do Umami configurado no servidor (UMAMI_USERNAME) não enxerga este site. Confira se o id é desta instância do Umami e se o site pertence a esse usuário ou a uma equipe dele.",
  };
}

/** GET autenticado, com uma única retentativa se o token cacheado tiver
 *  expirado no lado do Umami (401 → login de novo → repete uma vez). */
async function authedGet(
  config: UmamiConfig,
  path: string,
  params: Record<string, string | number | undefined>,
  phase: "STATS" | "METRICS",
): Promise<unknown> {
  const query = Object.entries(params)
    .filter(([, v]) => v !== undefined)
    .map(
      ([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`,
    )
    .join("&");
  const url = `${config.baseUrl}${path}${query ? `?${query}` : ""}`;

  const attempt = async (
    rejectedToken?: string,
  ): Promise<{ response: Response; token: string }> => {
    // Outra consulta paralela pode já ter renovado o token entre o nosso GET e
    // o 401. Só invalida se o cache ainda contiver exatamente o token rejeitado.
    if (rejectedToken && cachedToken?.token === rejectedToken) {
      cachedToken = null;
    }
    const token = await getToken(
      config,
      rejectedToken ? "TOKEN_REFRESH" : "LOGIN",
    );
    const response = await fetchWithTimeout(url, {
      headers: { Authorization: `Bearer ${token}` },
    });
    return { response, token };
  };

  let res: Response;
  let usedToken: string;
  try {
    let attempted = await attempt();
    res = attempted.response;
    if (res.status === 401) {
      attempted = await attempt(attempted.token);
      res = attempted.response;
    }
    usedToken = attempted.token;
  } catch (err) {
    if (err instanceof AnalyticsProviderUnavailableError) throw err;
    logProviderFailure({ endpoint: path, phase });
    throw new AnalyticsProviderUnavailableError(
      "Não foi possível consultar o Umami.",
      err,
      "UNAVAILABLE",
      phase,
    );
  }

  if (!res.ok) {
    const failure =
      res.status === 401
        ? await diagnoseUnauthorized(config, usedToken)
        : classifyHttpFailure(res.status);
    logProviderFailure({ endpoint: path, phase, statusCode: res.status });
    throw new AnalyticsProviderUnavailableError(
      failure.message,
      undefined,
      failure.code,
      phase,
      res.status,
    );
  }

  try {
    return await res.json();
  } catch (err) {
    throw new AnalyticsProviderUnavailableError(
      "Resposta inválida do Umami.",
      err,
      "INVALID_RESPONSE",
      phase,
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
        undefined,
        // CONFIGURATION, não UNAVAILABLE: credencial ausente é problema do
        // SERVIDOR, não deste cliente. Sem essa classificação o erro era
        // gravado em ClientIntegration.lastError e cada cliente aparecia
        // individualmente quebrado por causa de uma env var — ver
        // markSyncResult em analytics/repository.ts.
        "CONFIGURATION",
      );
    }
    const raw = (await authedGet(
      config,
      `/api/websites/${encodeURIComponent(externalWebsiteId)}/stats`,
      { startAt: period.startAt, endAt: period.endAt },
      "STATS",
    )) as Record<
      string,
      number | string | { value?: number } | null | undefined
    >;

    const val = (key: string): number => {
      const value = raw?.[key];
      const candidate =
        typeof value === "object" && value !== null ? value.value : value;
      const parsed = Number(candidate ?? 0);
      return Number.isFinite(parsed) ? parsed : 0;
    };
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
        undefined,
        // CONFIGURATION, não UNAVAILABLE: credencial ausente é problema do
        // SERVIDOR, não deste cliente. Sem essa classificação o erro era
        // gravado em ClientIntegration.lastError e cada cliente aparecia
        // individualmente quebrado por causa de uma env var — ver
        // markSyncResult em analytics/repository.ts.
        "CONFIGURATION",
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
      "METRICS",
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
        undefined,
        // CONFIGURATION, não UNAVAILABLE: credencial ausente é problema do
        // SERVIDOR, não deste cliente. Sem essa classificação o erro era
        // gravado em ClientIntegration.lastError e cada cliente aparecia
        // individualmente quebrado por causa de uma env var — ver
        // markSyncResult em analytics/repository.ts.
        "CONFIGURATION",
      );
    }
    const providerMetricType: Record<AnalyticsMetricType, string> = {
      url: "path",
      referrer: "referrer",
      utm_source: "utmSource",
      utm_medium: "utmMedium",
      utm_campaign: "utmCampaign",
      browser: "browser",
      os: "os",
      device: "device",
      country: "country",
      event: "event",
    };
    const raw = (await authedGet(
      config,
      `/api/websites/${encodeURIComponent(externalWebsiteId)}/metrics`,
      {
        startAt: period.startAt,
        endAt: period.endAt,
        type: providerMetricType[type],
        limit,
      },
      "METRICS",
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

  async testConnection(externalWebsiteId: string): Promise<void> {
    const config = readConfig();
    if (!config) {
      throw new AnalyticsProviderUnavailableError(
        "Umami não configurado no servidor.",
        undefined,
        "CONFIGURATION",
      );
    }
    const now = Date.now();
    await authedGet(
      config,
      `/api/websites/${encodeURIComponent(externalWebsiteId)}/stats`,
      { startAt: now - 60 * 60 * 1000, endAt: now },
      "STATS",
    );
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
