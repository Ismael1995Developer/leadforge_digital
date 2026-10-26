/**
 * Helper de autenticação compartilhado pelos controllers do domínio CRM.
 *
 * O `AuthGuard` global já aplica `requireAuth` (e conta o uso da chave de API
 * uma vez); aqui só se lê o principal, sem recontar — mesmo padrão dos
 * controllers de propostas/contratos.
 */

import { UnauthorizedError } from "@backend/lib/api-errors";
import { getRequestPrincipal } from "@backend/lib/auth/request-principal";

export async function usuarioAutenticado() {
  const user = await getRequestPrincipal();
  if (!user?.id) throw new UnauthorizedError();
  return user;
}

/** `AAAA-MM`, mês 01–12 — mesma regex das rotas Next de metas/KPIs. */
export const PERIODO_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;
