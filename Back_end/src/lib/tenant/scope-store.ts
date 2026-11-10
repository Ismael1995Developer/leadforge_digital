/**
 * Escopo de tenant SaaS liberado para ESTA requisição (Bug-021, I.3; decisão
 * T1 da Feature-017, seção 14.12). Arquivo-folha: só guarda e devolve.
 *
 * Quem grava é sempre um guard que já classificou o principal no banco:
 * `requireTenantAuth` (via `withTenantScope` no Next ou o `AuthGuard` com
 * `@TenantScoped()` no Nest). Nada aqui lê JWT, cookie, header ou corpo.
 *
 * Duas casas, uma leitura:
 * - Next: `AsyncLocalStorage` próprio, aberto por `runInTenantScope` em volta
 *   do handler da rota.
 * - Nest: `WeakMap` chaveado pelo contexto da requisição
 *   (`activeRequestContext()`, aberto pelo middleware), o mesmo padrão da
 *   memória por requisição do classificador. O guard grava; o handler, que
 *   roda no mesmo contexto, lê.
 *
 * Sem escopo, `activeTenantScope()` devolve `null` e tenant/espaço seguem o
 * caminho da agência, que nega conta SaaS (I.2).
 */

import { AsyncLocalStorage } from "node:async_hooks";
import {
  activeRequestContext,
  type RequestContextSource,
} from "@backend/lib/auth/request-context";
import type { SpaceId } from "@backend/lib/spaces/config";

export interface TenantScope {
  /** Usuário da sessão que o guard classificou. */
  readonly userId: string;
  /** Tenant próprio, lido no banco pelo classificador. */
  readonly tenantId: string;
  /** Sempre `SAAS_SPACE` (D37). */
  readonly space: SpaceId;
}

const nextStore = new AsyncLocalStorage<TenantScope>();
const nestScopes = new WeakMap<RequestContextSource, TenantScope>();

function congelado(scope: TenantScope): TenantScope {
  return Object.freeze({
    userId: scope.userId,
    tenantId: scope.tenantId,
    space: scope.space,
  });
}

/** Next: roda `fn` com `scope` como o escopo da requisição. */
export function runInTenantScope<T>(scope: TenantScope, fn: () => T): T {
  return nextStore.run(congelado(scope), fn);
}

/**
 * Nest: grava o escopo no contexto da requisição corrente. Sem contexto
 * aberto (fora do Nest), lança: gravar "em lugar nenhum" faria o handler cair
 * no caminho da agência sem aviso.
 */
export function markTenantScope(scope: TenantScope): void {
  const ctx = activeRequestContext();
  if (!ctx) {
    throw new Error("markTenantScope fora de um contexto de requisição.");
  }
  nestScopes.set(ctx, congelado(scope));
}

/** Escopo liberado da requisição corrente, ou `null`. */
export function activeTenantScope(): TenantScope | null {
  const doNext = nextStore.getStore();
  if (doNext) return doNext;
  const ctx = activeRequestContext();
  return ctx ? (nestScopes.get(ctx) ?? null) : null;
}

/**
 * Escopo liberado, conferido contra o principal da requisição. Só vale para o
 * MESMO usuário, por sessão. Divergência é defeito (o escopo não pertence a
 * quem chama): lança erro comum (500), nunca cai para outro tenant.
 */
export function tenantScopeFor(
  principal: { id?: string | null; via?: string | null } | null | undefined,
): TenantScope | null {
  const scope = activeTenantScope();
  if (!scope) return null;
  if (principal?.via !== "session" || principal.id !== scope.userId) {
    throw new Error("Escopo de tenant divergente do principal da requisição.");
  }
  return scope;
}
