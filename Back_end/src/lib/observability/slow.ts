/**
 * Rota e consulta lentas (Feature-045.10) — a parte pura: limiar, controle de
 * repetição e o que pode ir para o log.
 *
 * O log é o técnico que já existe (`logWarn`: arquivo + `TechnicalLogEvent`).
 * Para não encher o banco quando um endpoint fica lento de vez, cada rota (ou
 * tabela+operação) avisa no máximo uma vez por janela.
 *
 * Nunca vai para o log: query string (pode ter token), parâmetros do SQL ou o
 * SQL inteiro. Só o padrão da rota e a tabela + operação.
 */

export const SLOW_ROUTE_MS = 1_000;
export const SLOW_QUERY_MS = 1_000;
/** Um aviso por chave a cada 60 s. */
export const SLOW_REPORT_WINDOW_MS = 60_000;

const lastReport = new Map<string, number>();

/** `true` se esta chave ainda não avisou na janela atual (e marca o aviso). */
export function shouldReportSlow(
  key: string,
  now: number = Date.now(),
): boolean {
  const last = lastReport.get(key);
  if (last !== undefined && now - last < SLOW_REPORT_WINDOW_MS) return false;
  lastReport.set(key, now);
  // Sem crescer sem limite: rotas com id no caminho já viram padrão, mas a
  // reserva cobre o caso de uma rota sem padrão.
  if (lastReport.size > 500) {
    for (const [k, t] of lastReport) {
      if (now - t >= SLOW_REPORT_WINDOW_MS) lastReport.delete(k);
    }
  }
  return true;
}

/** Só para teste. */
export function resetSlowReports(): void {
  lastReport.clear();
}

/**
 * Rótulo da rota: o padrão do Nest/Express (`/api/painel/crm/:id`) quando
 * conhecido; senão o caminho sem query string, com ids longos trocados por
 * `:id` para agrupar.
 */
export function routeLabel(input: {
  method: string;
  baseUrl?: string;
  routePath?: string | null;
  originalUrl: string;
}): string {
  const pattern =
    typeof input.routePath === "string" && input.routePath.length > 0
      ? `${input.baseUrl ?? ""}${input.routePath}`
      : input.originalUrl
          .split("?")[0]
          .split("/")
          .map((seg) => (/^[A-Za-z0-9_-]{16,}$|^\d+$/.test(seg) ? ":id" : seg))
          .join("/");
  return `${input.method.toUpperCase()} ${pattern}`;
}

/** Tabela e operação de um SQL do Prisma, sem nada do conteúdo. */
export function sqlTarget(query: string): string {
  const op = /^\s*(SELECT|INSERT|UPDATE|DELETE|WITH|BEGIN|COMMIT)\b/i.exec(
    query,
  )?.[1];
  const table = /(?:FROM|INTO|UPDATE)\s+(?:"\w+"\.)?"(\w+)"/i.exec(query)?.[1];
  return `${(op ?? "SQL").toUpperCase()} ${table ?? "?"}`;
}
