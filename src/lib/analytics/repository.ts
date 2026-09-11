/**
 * Repositório de Analytics (Tráfego > aba Analytics). Única camada que
 * conhece `ClientIntegration` (platform=UMAMI) pro lado de LEITURA — rotas e
 * UI nunca leem o modelo diretamente. A CRIAÇÃO/EDIÇÃO do vínculo cliente↔site
 * (externalId, apelido, ligar/desligar) reaproveita a ficha de Integrações já
 * existente (`src/lib/integracoes/repository.ts`, aba "Integrações" do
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

import { prisma } from "@/lib/prisma";
import { getCurrentTenantId } from "@/lib/tenant/context";
import { getActiveSpaceId } from "@/lib/spaces/server";
import { logWarn } from "@/lib/observability/logger";
import { UmamiAnalyticsProvider } from "./umami-provider";
import { withCache, ANALYTICS_CACHE_TTL_MS } from "./cache";
import {
  AnalyticsProviderUnavailableError,
  type AnalyticsEventCount,
  type AnalyticsMetricRow,
  type AnalyticsPeriod,
  type AnalyticsProvider,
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

async function findIntegrationRow(clientId: string) {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpaceId();
  return prisma.clientIntegration.findFirst({
    where: {
      clientId,
      tenantId,
      space,
      platform: "UMAMI",
      deletedAt: null,
    },
  });
}

async function markSyncResult(
  clientId: string,
  ok: boolean,
  errorMessage?: string,
): Promise<void> {
  try {
    await prisma.clientIntegration.updateMany({
      where: { clientId, platform: "UMAMI" },
      data: ok
        ? { lastSyncAt: new Date(), lastError: null }
        : { lastError: (errorMessage ?? "Erro desconhecido").slice(0, 500) },
    });
  } catch {
    // Nunca deixa a gravação de status derrubar a resposta do dashboard.
  }
}

// ---------------------------------------------------------------------------
// Dashboard — bloco agregado usado pela aba Analytics.
// ---------------------------------------------------------------------------

export interface AnalyticsDashboardDTO {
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
}

const EMPTY_DASHBOARD: Omit<AnalyticsDashboardDTO, "connected" | "domain"> = {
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

export async function getAnalyticsDashboard(
  clientId: string,
  period: AnalyticsPeriod,
): Promise<AnalyticsDashboardDTO> {
  const row = await findIntegrationRow(clientId);
  if (!row || row.status === "DISABLED" || !row.externalId) {
    return { connected: false, domain: null, ...EMPTY_DASHBOARD };
  }
  const domain = row.externalName;
  const externalId = row.externalId;
  // Inclui tenantId+space+clientId (não só externalId) de propósito: o
  // externalId é um valor livre digitado na ficha de Integrações, sem
  // garantia de unicidade entre tenants — sem esse prefixo, dois tenants
  // configurados (por engano ou não) com o mesmo website id do Umami
  // compartilhariam a mesma entrada de cache.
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

    await markSyncResult(clientId, true);

    return {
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
    await markSyncResult(clientId, false, message);

    return {
      connected: true,
      domain,
      ...EMPTY_DASHBOARD,
      unavailableReason: message,
    };
  }
}
