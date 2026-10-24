/**
 * Repositório de Analytics (Tráfego > aba Analytics). Única camada que
 * conhece `ClientIntegration` (platform=UMAMI) pro lado de LEITURA — rotas e
 * UI nunca leem o modelo diretamente. A CRIAÇÃO/EDIÇÃO do vínculo cliente↔site
 * (externalId, apelido, ligar/desligar) reaproveita a ficha de Integrações já
 * existente (`Back_end/src/lib/integracoes/repository.ts`, aba "Integrações" do
 * cliente) — não duplicada aqui; `UMAMI` foi só adicionada à lista de
 * plataformas suportadas por aquele módulo.
 *
 * Garantia de isolamento por tenant: o `externalWebsiteId` usado pra chamar
 * o provedor é SEMPRE resolvido a partir de uma consulta escopada por
 * `tenantId`+`space`+`clientId`, nunca aceito cru de fora — um chamador não
 * pode "adivinhar" o id do site de outro tenant, porque ele nunca é o
 * parâmetro de entrada, é o resultado de uma busca já filtrada.
 *
 * Degrada graciosamente: cliente sem integração configurada, Umami
 * desligado, ou qualquer erro do provedor NUNCA lança pro chamador da
 * rota — vira `{ connected: false, ... }` ou um bloco com `available:
 * false`. Analytics não pode derrubar CRM/Financeiro/Tarefas nem o resto da
 * aba Tráfego.
 */

import { SIGNED_CONTRACT_OR_SITE_PACKAGE } from "@backend/lib/external-addons/entitlement-origin";
import { prisma } from "@backend/lib/prisma";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { logWarn } from "@backend/lib/observability/logger";
import { UmamiAnalyticsProvider } from "./umami-provider";
import { withCache, ANALYTICS_CACHE_TTL_MS } from "./cache";
import {
  AnalyticsProviderUnavailableError,
  type AnalyticsEventCount,
  type AnalyticsMetricRow,
  type AnalyticsPeriod,
  type AnalyticsProvider,
  type AnalyticsProviderFailureCode,
  type AnalyticsSummary,
} from "./types";

// Injeção simples pra teste unitário substituir por um provedor mock — sem
// framework de DI, só um setter modulewide (mesmo padrão leve já usado em
// outros pontos do projeto pra "trocar a implementação em teste").
let provider: AnalyticsProvider = new UmamiAnalyticsProvider();
export function __setAnalyticsProviderForTests(p: AnalyticsProvider): void {
  provider = p;
}
export function __resetAnalyticsProviderForTests(): void {
  provider = new UmamiAnalyticsProvider();
}

async function findIntegrationContext(clientId: string) {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpaceId();
  const [row, entitlement] = await Promise.all([
    prisma.clientIntegration.findFirst({
      where: {
        clientId,
        tenantId,
        space,
        platform: "UMAMI",
        deletedAt: null,
      },
    }),
    prisma.clientFeatureEntitlement.findFirst({
      where: {
        clientId,
        tenantId,
        space,
        featureKey: "analytics.traffic",
        active: true,
        AND: [SIGNED_CONTRACT_OR_SITE_PACKAGE],
      },
      select: { id: true },
    }),
  ]);
  return {
    row,
    commercialAccess: entitlement
      ? ("ACTIVE" as const)
      : row
        ? ("LEGACY" as const)
        : ("NONE" as const),
  };
}

/**
 * Grava o resultado da sincronização na integração DAQUELE cliente.
 *
 * Falha de CONFIGURATION (credencial do Umami ausente no servidor) é
 * deliberadamente ignorada aqui: é um problema global, de infraestrutura, e
 * gravá-la por cliente produz dois estragos — todo cliente passa a parecer
 * individualmente quebrado por causa de uma env var, e o erro fica colado na
 * linha mesmo depois de o servidor ser configurado, porque só uma
 * sincronização bem-sucedida limparia o campo. O estado global é comunicado
 * pela própria resposta (`unavailableReason`/`status`), não pelo histórico do
 * cliente.
 */
async function markSyncResult(
  integration: {
    id: string;
    tenantId: string;
    space: string;
    clientId: string;
  },
  ok: boolean,
  errorMessage?: string,
  failureCode?: AnalyticsProviderFailureCode,
): Promise<void> {
  if (!ok && failureCode === "CONFIGURATION") return;
  try {
    await prisma.clientIntegration.updateMany({
      where: {
        id: integration.id,
        tenantId: integration.tenantId,
        space: integration.space,
        clientId: integration.clientId,
        platform: "UMAMI",
        status: { not: "DISABLED" },
      },
      data: ok
        ? { status: "CONNECTED", lastSyncAt: new Date(), lastError: null }
        : {
            status: "ERROR",
            lastError: (errorMessage ?? "Erro desconhecido").slice(0, 500),
          },
    });
  } catch {
    // Nunca deixa a gravação de status derrubar a resposta do dashboard.
  }
}

// ---------------------------------------------------------------------------
// Dashboard — bloco agregado usado pela aba Analytics.
// ---------------------------------------------------------------------------

export interface AnalyticsDashboardDTO {
  configured: boolean;
  connected: boolean;
  available: boolean;
  domain: string | null;
  summary: AnalyticsSummary | null;
  series: { date: string; pageviews: number; visitors: number }[];
  topPages: AnalyticsMetricRow[];
  referrers: AnalyticsMetricRow[];
  utmSources: AnalyticsMetricRow[];
  devices: AnalyticsMetricRow[];
  browsers: AnalyticsMetricRow[];
  operatingSystems: AnalyticsMetricRow[];
  countries: AnalyticsMetricRow[];
  events: AnalyticsEventCount[];
  /** Mensagem curta e segura pra mostrar na UI quando `available: false` —
   *  nunca stack trace, nunca detalhe interno do provedor. */
  unavailableReason: string | null;
  /** LEGACY preserva integrações Umami anteriores ao catálogo comercial. */
  commercialAccess: "ACTIVE" | "LEGACY" | "NONE";
  connectionStatus:
    | "NOT_CONFIGURED"
    | "CONFIGURED"
    | "CONNECTED"
    | "AUTH_ERROR"
    | "FORBIDDEN"
    | "NOT_FOUND"
    | "UNAVAILABLE";
}

const EMPTY_DASHBOARD: Omit<
  AnalyticsDashboardDTO,
  | "configured"
  | "connected"
  | "domain"
  | "commercialAccess"
  | "connectionStatus"
> = {
  available: false,
  summary: null,
  series: [],
  topPages: [],
  referrers: [],
  utmSources: [],
  devices: [],
  browsers: [],
  operatingSystems: [],
  countries: [],
  events: [],
  unavailableReason: null,
};

function statusFromError(
  error: unknown,
): AnalyticsDashboardDTO["connectionStatus"] {
  if (!(error instanceof AnalyticsProviderUnavailableError)) {
    return "UNAVAILABLE";
  }
  if (error.code === "AUTHENTICATION") return "AUTH_ERROR";
  if (error.code === "AUTHORIZATION") return "FORBIDDEN";
  if (error.code === "NOT_FOUND") return "NOT_FOUND";
  return "UNAVAILABLE";
}

export interface AnalyticsConnectionTestDTO {
  ok: boolean;
  status: AnalyticsDashboardDTO["connectionStatus"];
  message: string;
}

export async function testAnalyticsConnection(
  clientId: string,
): Promise<AnalyticsConnectionTestDTO> {
  const { row } = await findIntegrationContext(clientId);
  if (!row?.externalId || row.status === "DISABLED") {
    return {
      ok: false,
      status: row?.externalId ? "CONFIGURED" : "NOT_CONFIGURED",
      message: row?.externalId
        ? "Ative a integração antes de testar."
        : "Configure o website id antes de testar.",
    };
  }

  try {
    await provider.testConnection(row.externalId);
    await markSyncResult(row, true);
    return { ok: true, status: "CONNECTED", message: "Conexão válida." };
  } catch (error) {
    const message =
      error instanceof AnalyticsProviderUnavailableError
        ? error.message
        : "Umami indisponível no momento.";
    await markSyncResult(
      row,
      false,
      message,
      error instanceof AnalyticsProviderUnavailableError
        ? error.code
        : undefined,
    );
    return { ok: false, status: statusFromError(error), message };
  }
}

export async function getAnalyticsDashboard(
  clientId: string,
  period: AnalyticsPeriod,
): Promise<AnalyticsDashboardDTO> {
  const { row, commercialAccess } = await findIntegrationContext(clientId);
  if (!row || row.status === "DISABLED" || !row.externalId) {
    return {
      configured: Boolean(row?.externalId),
      connected: false,
      domain: null,
      commercialAccess,
      connectionStatus: row?.externalId ? "CONFIGURED" : "NOT_CONFIGURED",
      ...EMPTY_DASHBOARD,
    };
  }
  const domain = row.externalName;
  const externalId = row.externalId;
  // Inclui tenantId+space+clientId (não só externalId) de propósito: o
  // externalId é um valor livre digitado na ficha de Integrações, sem
  // garantia de unicidade entre tenants — sem esse prefixo, dois tenants
  // configurados (por engano ou não) com o mesmo website id do Umami
  // compartilhariam a mesma entrada de cache.
  const cacheKeyBase = `analytics:${row.tenantId}:${row.space}:${row.clientId}:${externalId}:${period.startAt}:${period.endAt}`;

  try {
    const [
      summary,
      series,
      topPages,
      referrers,
      utmSources,
      devices,
      browsers,
      operatingSystems,
      countries,
      events,
    ] = await Promise.all([
      withCache(`${cacheKeyBase}:summary`, ANALYTICS_CACHE_TTL_MS, () =>
        provider.getSummary(externalId, period),
      ),
      withCache(`${cacheKeyBase}:series`, ANALYTICS_CACHE_TTL_MS, () =>
        provider.getPageviewsSeries(externalId, period),
      ),
      withCache(`${cacheKeyBase}:url`, ANALYTICS_CACHE_TTL_MS, () =>
        provider.getMetrics(externalId, period, "url"),
      ),
      withCache(`${cacheKeyBase}:referrer`, ANALYTICS_CACHE_TTL_MS, () =>
        provider.getMetrics(externalId, period, "referrer"),
      ),
      withCache(`${cacheKeyBase}:utm_source`, ANALYTICS_CACHE_TTL_MS, () =>
        provider.getMetrics(externalId, period, "utm_source"),
      ),
      withCache(`${cacheKeyBase}:device`, ANALYTICS_CACHE_TTL_MS, () =>
        provider.getMetrics(externalId, period, "device"),
      ),
      withCache(`${cacheKeyBase}:browser`, ANALYTICS_CACHE_TTL_MS, () =>
        provider.getMetrics(externalId, period, "browser"),
      ),
      withCache(`${cacheKeyBase}:os`, ANALYTICS_CACHE_TTL_MS, () =>
        provider.getMetrics(externalId, period, "os"),
      ),
      withCache(`${cacheKeyBase}:country`, ANALYTICS_CACHE_TTL_MS, () =>
        provider.getMetrics(externalId, period, "country"),
      ),
      withCache(`${cacheKeyBase}:events`, ANALYTICS_CACHE_TTL_MS, () =>
        provider.getEventCounts(externalId, period),
      ),
    ]);

    await markSyncResult(row, true);

    return {
      configured: true,
      connected: true,
      available: true,
      domain,
      summary,
      series,
      topPages,
      referrers,
      utmSources,
      devices,
      browsers,
      operatingSystems,
      countries,
      events,
      unavailableReason: null,
      commercialAccess,
      connectionStatus: "CONNECTED",
    };
  } catch (err) {
    const message =
      err instanceof AnalyticsProviderUnavailableError
        ? err.message
        : "Erro inesperado ao consultar analytics.";
    void logWarn({
      scope: "analytics",
      action: "dashboard-degraded",
      message: `Dashboard de analytics indisponível para client ${clientId}: ${message}`,
    });
    await markSyncResult(
      row,
      false,
      message,
      err instanceof AnalyticsProviderUnavailableError ? err.code : undefined,
    );

    return {
      configured: true,
      connected: false,
      domain,
      ...EMPTY_DASHBOARD,
      unavailableReason: message,
      commercialAccess,
      connectionStatus: statusFromError(err),
    };
  }
}
