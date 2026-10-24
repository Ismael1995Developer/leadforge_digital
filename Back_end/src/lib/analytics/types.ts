/**
 * Contrato desacoplado de provedor de analytics de site (Fase "Tráfego +
 * Umami"). O resto da LeadForge fala só com `AnalyticsProvider` — nunca com
 * a estrutura interna do Umami — pra permitir trocar/adicionar provedor
 * (Google Analytics, Plausible, Matomo) sem tocar rota/UI. Hoje só existe
 * `UmamiAnalyticsProvider` (ver `umami-provider.ts`); a interface é
 * deliberadamente pequena — cobre só o que o dashboard usa hoje, sem
 * overengineering pra funcionalidade que o Umami tem mas a LeadForge ainda
 * não expõe (funnels, journeys, retention, replays).
 */

/** Intervalo de tempo em epoch milissegundos (UTC) — mesmo formato que a
 *  API do Umami espera (`startAt`/`endAt`). */
export interface AnalyticsPeriod {
  startAt: number;
  endAt: number;
}

export interface AnalyticsSummary {
  /** Visitantes únicos no período (deduplicados pelo provedor). */
  visitors: number;
  /** Visitas/sessões (uma sessão pode ter várias pageviews). */
  visits: number;
  /** Total de pageviews. */
  pageviews: number;
  /** % de sessões com só 1 pageview (0-100). Null se o provedor não devolveu. */
  bounceRate: number | null;
  /** Duração média de sessão em segundos. Null se o provedor não devolveu. */
  avgVisitDurationSeconds: number | null;
  /** Pageviews por sessão. */
  pagesPerVisit: number | null;
}

export interface AnalyticsMetricRow {
  /** Valor da dimensão (ex.: "/precos", "google.com", "Chrome", "BR"). */
  label: string;
  /** Contagem de eventos/sessões associados a esse valor. */
  value: number;
}

export type AnalyticsMetricType =
  | "url" // páginas mais acessadas
  | "referrer" // origem do tráfego
  | "utm_source"
  | "utm_medium"
  | "utm_campaign"
  | "browser"
  | "os"
  | "device"
  | "country"
  | "event"; // nome do evento customizado (ver EVENTS.md)

export interface AnalyticsEventCount {
  eventName: string;
  count: number;
}

export type AnalyticsProviderFailureCode =
  | "CONFIGURATION"
  | "AUTHENTICATION"
  | "AUTHORIZATION"
  | "NOT_FOUND"
  | "INVALID_REQUEST"
  | "UNAVAILABLE"
  | "INVALID_RESPONSE";

export type AnalyticsProviderPhase =
  | "LOGIN"
  | "STATS"
  | "METRICS"
  | "TOKEN_REFRESH";

/** Erro de provedor indisponível/timeout — nunca deixa vazar detalhe interno
 *  (URL, credencial) pro chamador; a mensagem é sempre segura pra log/UI. */
export class AnalyticsProviderUnavailableError extends Error {
  constructor(
    message = "Provedor de analytics indisponível.",
    readonly cause?: unknown,
    readonly code: AnalyticsProviderFailureCode = "UNAVAILABLE",
    readonly phase?: AnalyticsProviderPhase,
    readonly statusCode?: number,
  ) {
    super(message);
    this.name = "AnalyticsProviderUnavailableError";
  }
}

/**
 * Provedor de analytics de site — implementado hoje só por
 * `UmamiAnalyticsProvider`. Todo método recebe o id do site NO PROVEDOR
 * (nunca o `clientId` da LeadForge — essa tradução é feita em
 * `repository.ts`, a única camada que conhece `ClientIntegration`).
 *
 * Todo método deve LANÇAR `AnalyticsProviderUnavailableError` em vez de
 * deixar vazar o erro cru do HTTP client — `repository.ts` decide como
 * degradar (nunca deixa a falta de analytics derrubar o resto do painel).
 */
export interface AnalyticsProvider {
  readonly name: string;

  getSummary(
    externalWebsiteId: string,
    period: AnalyticsPeriod,
  ): Promise<AnalyticsSummary>;

  /** Série temporal de pageviews (um ponto por dia) — usada no gráfico do
   *  dashboard, mesmo grão de `AdDailyEntry` (uma linha por dia). */
  getPageviewsSeries(
    externalWebsiteId: string,
    period: AnalyticsPeriod,
  ): Promise<{ date: string; pageviews: number; visitors: number }[]>;

  /** Top N valores de uma dimensão (páginas, referrers, UTM, device...). */
  getMetrics(
    externalWebsiteId: string,
    period: AnalyticsPeriod,
    type: AnalyticsMetricType,
    limit?: number,
  ): Promise<AnalyticsMetricRow[]>;

  /** Contagem de eventos customizados no período (ex.: whatsapp_click). */
  getEventCounts(
    externalWebsiteId: string,
    period: AnalyticsPeriod,
  ): Promise<AnalyticsEventCount[]>;

  /** Autentica e comprova acesso ao website configurado sem expor credenciais. */
  testConnection(externalWebsiteId: string): Promise<void>;

  /** Confere se o provedor está alcançável (usado por health-check e pela
   *  aba Monitoramento) — nunca lança, sempre devolve um booleano. */
  healthCheck(): Promise<boolean>;
}
