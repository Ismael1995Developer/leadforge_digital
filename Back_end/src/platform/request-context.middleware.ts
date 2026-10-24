/**
 * Abre o RequestContext (PR 3.1) para cada requisição do backend NestJS.
 *
 * Dentro dele, `requireAuth`, `getCurrentTenantId`, `getActiveSpaceId` e o
 * resto do domínio leem sessão, headers e cookies DESTA requisição — e nunca
 * do Next. A sessão é calculada uma vez por requisição (memoizada).
 */

import type { NextFunction, Request, Response } from "express";
import {
  runWithRequestContext,
  type RequestContextSource,
  type RequestSessionUser,
} from "@backend/lib/auth/request-context";
import { sessionFromCookieHeader } from "@backend/lib/auth/session-from-cookie";

/** Valor de um cookie do header `Cookie` (mesmo parser do `auth.ts`). */
export function readCookieFromHeader(
  header: string | undefined,
  name: string,
): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function requestContextMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  let sessao: Promise<{ user?: RequestSessionUser } | null> | undefined;
  const source: RequestContextSource = {
    session: () => (sessao ??= sessionFromCookieHeader(req.headers.cookie)),
    header: (name) => req.get(name) ?? null,
    cookie: (name) => readCookieFromHeader(req.headers.cookie, name),
    setCookie: (name, value, o) => {
      res.cookie(name, value, {
        httpOnly: o.httpOnly,
        sameSite: o.sameSite,
        secure: o.secure,
        path: o.path,
        // Next recebe segundos; Express, milissegundos.
        maxAge: o.maxAge === undefined ? undefined : o.maxAge * 1000,
      });
    },
  };
  runWithRequestContext(source, () => next());
}
