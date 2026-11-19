/**
 * Mede cada requisição do backend NestJS e avisa (WARN no log técnico) a que
 * passar de 1 s — Feature-045.10. Só o padrão da rota, o método, o status e o
 * tempo; nunca query string, corpo ou header. No máximo um aviso por rota por
 * minuto. Falha do log nunca afeta a resposta.
 */

import type { NextFunction, Request, Response } from "express";
import { logWarn } from "@backend/lib/observability/logger";
import {
  SLOW_ROUTE_MS,
  routeLabel,
  shouldReportSlow,
} from "@backend/lib/observability/slow";

export function slowRequestMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const start = process.hrtime.bigint();
  res.on("finish", () => {
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    if (ms < SLOW_ROUTE_MS) return;
    const route = routeLabel({
      method: req.method,
      baseUrl: req.baseUrl,
      routePath: (req.route as { path?: string } | undefined)?.path ?? null,
      originalUrl: req.originalUrl,
    });
    if (!shouldReportSlow(`route:${route}`)) return;
    void logWarn({
      scope: "api",
      action: "slow_route",
      message: `Rota lenta: ${route} levou ${Math.round(ms)} ms`,
      method: req.method,
      path: route.slice(route.indexOf(" ") + 1),
      statusCode: res.statusCode,
      metadata: { ms: Math.round(ms) },
    }).catch(() => {});
  });
  next();
}
