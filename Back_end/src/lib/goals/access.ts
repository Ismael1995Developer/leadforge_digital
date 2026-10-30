/**
 * Quem administra metas (GOALS.2): dono da conta ou Master, por sessão —
 * `requireTenantAdmin`, que já recusa chave de API (agente nunca escreve nem
 * lê meta nesta etapa). Tenant e espaço saem daqui, nunca do corpo:
 * - tenant: o do contexto administrativo (`access.tenantId`; para o Master, o
 *   tenant que ele escolheu administrar);
 * - espaço: o ativo, que `getActiveSpaceId` só devolve se o usuário tiver
 *   acesso a ele.
 * O fuso é o da empresa (`CompanyInfo.timezone`), que decide o mês travado.
 */

import { BadRequestError } from "@backend/lib/api-errors";
import { getBusinessHours } from "@backend/lib/empresa/repository";
import { getSpace } from "@backend/lib/spaces/config";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { requireSessionAuth } from "@backend/lib/auth-guard";
import { canReadFinance } from "@backend/lib/financeiro/authz";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import {
  getAdminAccess,
  requireTenantAdmin,
} from "@backend/lib/tenant/ownership";
import { isGoalsAvailableIn } from "./catalog";
import { COMPANY_GOAL_SPACE } from "./metrics-meta";
import type { GoalScope } from "./types";

export interface GoalsAdminContext {
  scope: GoalScope;
  actorId: string;
  timezone: string;
}

export async function requireGoalsAdmin(): Promise<GoalsAdminContext> {
  const access = await requireTenantAdmin();
  const space = await getActiveSpaceId();
  if (!isGoalsAvailableIn(getSpace(space))) {
    throw new BadRequestError("Metas não estão disponíveis neste espaço.");
  }
  const { timezone } = await getBusinessHours();
  return {
    scope: { tenantId: access.tenantId, space },
    actorId: access.user.id,
    timezone,
  };
}

/**
 * Metas da EMPRESA (Feature-005): o mesmo dono/Master por sessão, mas sobre
 * o escopo `COMPANY_GOAL_SPACE` — independe do espaço ativo, porque a meta
 * soma os espaços consolidados e não pertence a nenhum deles.
 */
export async function requireCompanyGoalsAdmin(): Promise<GoalsAdminContext> {
  const access = await requireTenantAdmin();
  const { timezone } = await getBusinessHours();
  return {
    scope: { tenantId: access.tenantId, space: COMPANY_GOAL_SPACE },
    actorId: access.user.id,
    timezone,
  };
}

/**
 * Rotas de Configurações › Metas: `?escopo=empresa` administra a meta da
 * empresa; sem ele, as do espaço ativo, como sempre. O escopo nunca vem do
 * corpo e o tenant nunca vem da requisição.
 */
export function requireGoalsAdminFor(
  searchParams: URLSearchParams,
): Promise<GoalsAdminContext> {
  return searchParams.get("escopo") === "empresa"
    ? requireCompanyGoalsAdmin()
    : requireGoalsAdmin();
}

export interface GoalsViewerContext {
  scope: GoalScope;
  canReadFinance: boolean;
  /** Dono/Master num espaço com metas — só para oferecer o atalho. */
  canManage: boolean;
}

/**
 * Quem LÊ as metas do espaço (Dashboard e Meu Dia): qualquer pessoa logada no
 * painel com acesso ao espaço ativo — o que ela vê, por métrica, decide
 * `./visibility.ts` com o Financeiro dela. Chave de API não lê. Tenant e
 * espaço saem da sessão, nunca da requisição.
 */
export async function requireGoalsViewer(): Promise<GoalsViewerContext> {
  await requireSessionAuth();
  const [tenantId, space, finance, admin] = await Promise.all([
    getCurrentTenantId(),
    getActiveSpaceId(),
    canReadFinance(),
    getAdminAccess(),
  ]);
  return {
    scope: { tenantId, space },
    canReadFinance: finance,
    canManage:
      Boolean(admin && (admin.master || admin.owner)) &&
      isGoalsAvailableIn(getSpace(space)),
  };
}
