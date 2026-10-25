/**
 * Quem pode DECIDIR e EMITIR uma consolidação: administrador humano
 * autenticado por sessão. Chave de agente nunca decide nem emite, mesmo com
 * concessão financeira de escrita; `requireFinance` (sem `apiKey`) já a
 * recusa, e aqui a checagem é repetida de forma explícita por ser o ponto
 * mais sensível do módulo.
 */

import { ForbiddenError } from "@/lib/api-errors";
import type { FinanceAccess } from "./authz";

export function assertHumanFinanceAdmin(access: FinanceAccess): void {
  if (access.user.via === "api-key") {
    throw new ForbiddenError(
      "Chave de agente não aprova nem emite consolidação de faturas.",
    );
  }
  if (access.user.role !== "admin" && !access.owner && !access.master) {
    throw new ForbiddenError(
      "Somente administrador financeiro aprova ou emite consolidação.",
    );
  }
}
