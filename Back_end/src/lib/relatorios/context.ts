/**
 * Contexto de um relatório (Fase C3): QUEM pede e em QUAL escopo.
 *
 * Tenant e espaço vêm SEMPRE da sessão/cookie — nunca de parâmetro da
 * requisição. `isAdmin` decide o que é dado financeiro (valor/hora,
 * valores estimados, exposição): o read-model simplesmente não devolve
 * esses campos para colaborador, e PDF/e-mail são montados a partir do
 * mesmo DTO — não há segundo caminho que "esqueça" de esconder.
 */

import { getActiveSpace } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { NotFoundError } from "@backend/lib/api-errors";
import type { SpaceConfig } from "@backend/lib/spaces/config";
import type { ReportKind } from "./validation";

export interface ReportContext {
  tenantId: string;
  space: SpaceConfig;
  viewerId: string;
  isAdmin: boolean;
  now: Date;
}

export interface ReportFilters {
  from: string;
  to: string;
  /** Colaborador (responsável/executor, conforme o relatório). */
  userId?: string;
  projectPlanId?: string;
  /** Só o Help Desk (2E) filtra por Cliente; os demais ignoram. */
  clientId?: string;
}

export async function resolveReportContext(user: {
  id: string;
  role?: string | null;
}): Promise<ReportContext> {
  const [space, tenantId] = await Promise.all([
    getActiveSpace(),
    getCurrentTenantId(),
  ]);
  return {
    tenantId,
    space,
    viewerId: user.id,
    isAdmin: user.role === "admin",
    now: new Date(),
  };
}

/** O relatório existe NESTE espaço? Aba escondida não é controle de acesso:
 *  a rota recusa (404) o que o espaço não oferece. */
export function reportAvailable(space: SpaceConfig, kind: ReportKind): boolean {
  if (!space.showReports) return false;
  if (kind === "tickets") return Boolean(space.showTickets);
  if (kind === "projetos") return Boolean(space.showProjectWorkspace);
  return true;
}

export function assertReportAvailable(
  space: SpaceConfig,
  kind: ReportKind,
): void {
  if (!reportAvailable(space, kind)) {
    throw new NotFoundError("Relatório indisponível neste espaço.");
  }
}
