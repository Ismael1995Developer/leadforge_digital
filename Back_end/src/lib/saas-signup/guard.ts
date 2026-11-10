/**
 * Bug-021 — o isolamento da agência num ponto só (etapa I.2).
 *
 * `assertAgencyActor` pergunta ao classificador (`resolveActorTenancy`, que lê
 * o banco: nunca claim de JWT, cookie ou espaço) se o principal é da agência e
 * recusa (403) tudo o mais: conta do cadastro sem tenant, conta com tenant
 * SaaS próprio, vínculo revogado ou ambíguo, usuário inativo. Falha fechada:
 * se o classificador não consegue decidir, a requisição falha, nunca abre.
 *
 * A memorização por requisição mora no próprio classificador (guard do Nest,
 * tenant e espaço perguntam a mesma coisa várias vezes sem somar consultas).
 *
 * Fica à parte de `isolation.ts` porque o login (`Front_End/src/auth.ts`)
 * importa `isolation.ts`, e este módulo depende do contexto da requisição.
 */

import { ForbiddenError } from "@backend/lib/api-errors";
import {
  resolveActorTenancy,
  type ActorPrincipal,
  type ActorTenancy,
} from "@backend/lib/tenant/actor-tenancy";

export const AGENCY_BLOCKED_MESSAGE =
  "Esta conta não acessa os módulos da agência.";

/**
 * Lança 403 quando o principal não é da agência. Sem principal identificado
 * (cron, job, teste sem sessão) não há o que classificar: quem chama já
 * decidiu a autenticação. Falha de leitura ou de configuração lança erro
 * comum (500), que `handleApiError` registra: nunca vira acesso.
 */
export async function assertAgencyActor(
  principal: ActorPrincipal | null | undefined,
): Promise<void> {
  if (!principal?.id) return;
  const tenancy = await resolveActorTenancy(principal);
  if (tenancy.kind === "agency") return;
  rejectTenancy(tenancy);
}

/**
 * A recusa de quem não pode passar, num ponto só (também usada por
 * `requireTenantAuth`, I.3): falha de leitura ou de configuração vira erro
 * comum (500); o resto, 403.
 */
export function rejectTenancy(tenancy: ActorTenancy): never {
  if (
    tenancy.kind === "denied" &&
    (tenancy.reason === "lookup_failed" || tenancy.reason === "config_error")
  ) {
    throw new Error(
      `Autorização indisponível (${tenancy.reason}${
        tenancy.reason === "config_error" ? ": verifique DEFAULT_TENANT_ID" : ""
      }).`,
    );
  }
  throw new ForbiddenError(AGENCY_BLOCKED_MESSAGE);
}
