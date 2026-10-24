/**
 * Hook oficial do Next.js (`onRequestError`) — captura erro de servidor que
 * escapa dos `try/catch` explícitos (ex.: exceção dentro de Server Component,
 * Server Action, ou do próprio `middleware.ts`) e manda pro mesmo log técnico
 * central das Fases 7.1/7.2 (`TechnicalLogEvent`, via `logError`).
 *
 * NÃO substitui `handleApiError` — as ~244 rotas de API continuam capturando
 * e logando seus próprios erros do jeito que já faziam (ver `Back_end/src/lib/api.ts`).
 * Este hook cobre só o que ESCAPA desse tratamento explícito:
 *   `handleApiError` → erro capturado dentro de um route handler.
 *   `onRequestError`  → erro que o próprio Next intercepta (render, action,
 *                       route handler sem try/catch, middleware).
 * Não há deduplicação: não há evidência de que o mesmo erro chegue nos dois
 * lugares (um route handler com `try { } catch { return handleApiError(e) }`
 * nunca deixa a exceção escapar pro Next, então nunca dispara este hook para
 * o mesmo erro — os dois caminhos são, na prática, mutuamente exclusivos).
 *
 * Guarda de runtime — OBRIGATÓRIO: nenhuma rota deste projeto roda em Edge
 * (todo `route.ts` declara `export const runtime = "nodejs"`; confirmado por
 * busca em `Front_End/src/app/api`), MAS `Front_End/src/middleware.ts` roda em Edge por padrão
 * (não declara `runtime`, e o Next não expõe um jeito de forçar Node ali sem
 * reescrever o guard de auth — fora de escopo aqui). Como `routeType` deste
 * hook inclui `"middleware"`, o Next compila (e portanto tenta resolver os
 * imports de) `instrumentation.ts` também para o bundle Edge.
 *
 * `Back_end/src/lib/observability/logger.ts` usa Prisma + `crypto` (Node-only). Import
 * dinâmico direto DENTRO de `onRequestError` NÃO basta — confirmado batendo
 * de frente com `npm run build`: mesmo atrás de `if (process.env.NEXT_RUNTIME
 * !== "nodejs") return`, o webpack ainda tenta resolver o alvo do `import()`
 * para montar o grafo de chunks do bundle Edge, e falha ("Module not found:
 * Can't resolve 'crypto'") — a eliminação de código morto por
 * `process.env.NEXT_RUNTIME` só acontece DEPOIS da resolução de módulos, não
 * antes. O padrão que o Next realmente exclui do bundle Edge é o import
 * dinâmico dentro de `register()` (mesmo padrão dos exemplos oficiais de
 * Sentry/OpenTelemetry) — por isso o logger só é carregado ali, guardado
 * atrás de `process.env.NEXT_RUNTIME === "nodejs"`, e `onRequestError` só
 * referencia a variável de módulo já resolvida (nunca importa nada sozinho).
 */

import type { Instrumentation } from "next";

let logError:
  | typeof import("@backend/lib/observability/logger").logError
  | undefined;

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    ({ logError } = await import("@backend/lib/observability/logger"));
    // Agendador interno das rotas de api/cron/* (no lugar do n8n). Mesmo
    // motivo do logger para o import ficar aqui dentro: Prisma/`os` não
    // existem no bundle Edge. Ele mesmo decide se liga (só com
    // INTERNAL_SCHEDULER=on e CRON_SECRET, nunca no build).
    const { startInternalScheduler } = await import(
      "@backend/lib/agendador/runner"
    );
    startInternalScheduler();
  }
}

export const onRequestError: Instrumentation.onRequestError = async (
  error,
  request,
  context,
) => {
  if (!logError) {
    // Edge (ex.: erro dentro do middleware): sem Prisma disponível aqui —
    // console é o único destino seguro possível.
    console.error("[next] erro não tratado (edge):", error);
    return;
  }

  try {
    const isError = error instanceof Error;

    await logError({
      scope: "next",
      action: "request-error",
      error,
      message: isError ? undefined : "Exceção não padrão lançada.",
      // `context.routePath` é o PADRÃO da rota (ex.: "/api/public/contratos/
      // [token]/assinar"), nunca o valor interpolado — ao contrário de
      // `request.path` (que o Next popula a partir de `req.url`, incluindo
      // query string E qualquer segmento dinâmico já substituído pelo valor
      // real). Como algumas rotas públicas usam token/segredo como segmento
      // de path (não só query string), só o padrão é seguro para persistir.
      path: context.routePath,
      method: request.method,
      metadata: {
        routerKind: context.routerKind,
        routeType: context.routeType,
        renderSource: context.renderSource,
        revalidateReason: context.revalidateReason,
        ...(isError ? {} : { thrown: error }),
      },
    });
  } catch {
    // logError nunca deveria lançar — se lançar mesmo assim, o hook não pode
    // virar uma nova falha da aplicação. Nenhuma recursão: não chama
    // `handleApiError` nem relança.
    console.error("[next] falha ao registrar erro não tratado:", error);
  }
};
