/**
 * De onde vêm sessão, headers e cookies da requisição — o ÚNICO ponto do
 * domínio que conhece o runtime HTTP.
 *
 * Duas fontes, nesta ordem:
 *
 * 1. Um contexto ativo (`runWithRequestContext`), que o backend NestJS abre
 *    por requisição. Com ele ativo, NADA é lido do Next: nem `auth()`, nem
 *    `headers()`, nem `cookies()` — misturar as duas fontes deixaria uma
 *    requisição ver a sessão de outra.
 * 2. Sem contexto ativo (o app Next de hoje, scripts e testes), exatamente o
 *    comportamento de antes: `next/headers` e a sessão do NextAuth.
 *
 * Contrato para quem abre o contexto: `session()` devolve a sessão JÁ
 * VALIDADA com as mesmas regras do `jwt` callback de `Front_End/src/auth.ts`
 * (revogação por `sessionsValidFrom`, usuário ativo, sessão curta, papel e
 * espaços relidos do banco). O domínio confia nela como confia no `auth()`.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { cookies, headers } from "next/headers";

/** Formato do `session.user` que o domínio lê (o mesmo do NextAuth). */
export interface RequestSessionUser {
  id?: string;
  email?: string | null;
  name?: string | null;
  role?: string | null;
  spaces?: string[];
  whatsappSpaces?: string[];
  tenantId?: string;
}

export interface RequestCookieOptions {
  httpOnly?: boolean;
  sameSite?: "lax" | "strict" | "none";
  secure?: boolean;
  path?: string;
  maxAge?: number;
}

export interface RequestContextSource {
  session(): Promise<{ user?: RequestSessionUser } | null>;
  header(name: string): string | null;
  cookie(name: string): string | null;
  setCookie(name: string, value: string, options: RequestCookieOptions): void;
}

const store = new AsyncLocalStorage<RequestContextSource>();

/** Executa `fn` com `source` como a requisição corrente (backend NestJS). */
export function runWithRequestContext<T>(
  source: RequestContextSource,
  fn: () => T,
): T {
  return store.run(source, fn);
}

/** Contexto aberto por `runWithRequestContext`, se houver. */
export function activeRequestContext(): RequestContextSource | undefined {
  return store.getStore();
}

/** Um header da requisição; fora de uma requisição (script, teste), nenhum. */
export async function readRequestHeader(name: string): Promise<string | null> {
  const ctx = activeRequestContext();
  if (ctx) return ctx.header(name);
  try {
    return (await headers()).get(name);
  } catch {
    return null;
  }
}

/** Valor de um cookie da requisição. */
export async function readRequestCookie(name: string): Promise<string | null> {
  const ctx = activeRequestContext();
  if (ctx) return ctx.cookie(name);
  return (await cookies()).get(name)?.value ?? null;
}

/** Grava um cookie na resposta (só onde o runtime permite, como antes). */
export async function writeRequestCookie(
  name: string,
  value: string,
  options: RequestCookieOptions,
): Promise<void> {
  const ctx = activeRequestContext();
  if (ctx) {
    ctx.setCookie(name, value, options);
    return;
  }
  (await cookies()).set(name, value, options);
}
