/**
 * Tipos do módulo de observabilidade técnica (Fase 7). Log TÉCNICO — erro de
 * sistema, stack, request/response — deliberadamente separado da trilha
 * comercial (`CommercialFlowEvent`, `Back_end/src/lib/comercial/eventos.ts`).
 */

export type LogLevel = "INFO" | "WARN" | "ERROR" | "CRITICAL";

/**
 * Entrada de log aceita pelo logger. Tudo aqui passa por sanitização
 * (`sanitize.ts`) antes de qualquer saída — nunca grave payload bruto de
 * webhook, header de autenticação ou dado pessoal em `metadata`.
 */
export interface LogInput {
  /** Origem lógica: "api", "cron", "webhook.mercadopago", "whatsapp.sync"... */
  scope: string;
  /** Operação específica dentro do scope, quando fizer sentido. */
  action?: string;
  /** Se omitida e `error` for um `Error`, usa `error.message`. */
  message?: string;
  /** Erro capturado, se houver — extrai `name`/`stack` automaticamente. */
  error?: unknown;
  requestId?: string;
  path?: string;
  method?: string;
  statusCode?: number;
  tenantId?: string;
  space?: string;
  userId?: string;
  /** Contexto estruturado adicional — sanitizado recursivamente. */
  metadata?: Record<string, unknown>;
}

/**
 * Filtros da listagem/exportação-do-banco de `TechnicalLogEvent` (Fase 7.6).
 * Superfície fixa e pequena de propósito — nunca repassada como um objeto
 * cru para o Prisma (`repository.ts` monta o `where` campo a campo).
 */
export interface TechnicalLogListFilters {
  level?: string;
  scope?: string;
  action?: string;
  requestId?: string;
  /** YYYY-MM-DD, inclusive. */
  from?: string;
  /** YYYY-MM-DD, inclusive. */
  to?: string;
  /** Busca por substring (case-insensitive) em `message`. */
  message?: string;
  page?: number;
  pageSize?: number;
}

/** Linha de listagem — sem `sanitizedStack`/`metadata` (ver `TechnicalLogDetail`). */
export interface TechnicalLogListItem {
  id: string;
  level: LogLevel;
  scope: string;
  action: string | null;
  message: string;
  errorName: string | null;
  requestId: string | null;
  path: string | null;
  method: string | null;
  statusCode: number | null;
  tenantId: string | null;
  space: string | null;
  userId: string | null;
  createdAt: string;
}

/** Detalhe completo — inclui `sanitizedStack`/`metadata`, já sanitizados na gravação. */
export interface TechnicalLogDetail extends TechnicalLogListItem {
  sanitizedStack: string | null;
  metadata: unknown;
}

export interface TechnicalLogCounters {
  critical: number;
  error: number;
  warn: number;
  /** critical + error + warn no período/filtros (sem o filtro de level). */
  total: number;
}

export interface TechnicalLogListResult {
  logs: TechnicalLogListItem[];
  /** Total de linhas batendo com TODOS os filtros (para paginação). */
  total: number;
  page: number;
  pageSize: number;
  counters: TechnicalLogCounters;
}
