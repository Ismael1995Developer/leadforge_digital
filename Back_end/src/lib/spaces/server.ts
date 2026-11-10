/**
 * Resolução do espaço ativo no servidor (lê o cookie da requisição).
 * Usado por route handlers, server components e repositórios — todos em
 * escopo de requisição, onde `cookies()` está disponível.
 *
 * Chamada por chave de API de agente de IA não tem cookie: o espaço vem do
 * header `X-LeadForge-Space`, sempre dentre os espaços do agente — e nunca
 * cai no padrão por omissão (ver `resolveAgentSpace`).
 */

import { BadRequestError, ForbiddenError } from "@backend/lib/api-errors";
import { assertAgencyActor } from "@backend/lib/saas-signup/guard";
import { tenantScopeFor } from "@backend/lib/tenant/scope-store";
import { readRequestCookie } from "@backend/lib/auth/request-context";
import {
  API_SPACE_HEADER,
  getRequestPrincipal,
  readRequestHeader,
  type RequestPrincipal,
} from "@backend/lib/auth/request-principal";
import {
  DEFAULT_SPACE,
  SPACE_COOKIE,
  SPACE_IDS,
  getSpace,
  isSpaceId,
} from "./config";
import type { SpaceConfig, SpaceId } from "./config";

/**
 * Espaços de quem chama. Admin (ou sessão sem role definido) vê todos;
 * colaborador vê só os espaços atribuídos, e sem nenhum cai no padrão para
 * não travar o painel. Agente por chave vê SÓ os atribuídos — sem nenhum,
 * nenhum.
 */
function allowedSpacesFor(user: RequestPrincipal | null): SpaceId[] {
  if (!user) return [DEFAULT_SPACE];
  const assigned = (user.spaces ?? []).filter(isSpaceId) as SpaceId[];
  if (user.via === "api-key") return assigned;
  if (user.role === "admin" || !user.role) return [...SPACE_IDS];
  return assigned.length ? assigned : [DEFAULT_SPACE];
}

export async function getAllowedSpaceIds(): Promise<SpaceId[]> {
  const user = await getRequestPrincipal();
  // Rota liberada a tenant SaaS (I.3): só o espaço do escopo (D37).
  const scope = tenantScopeFor(user);
  if (scope) return [scope.space];
  // Só a agência tem espaço nas rotas atuais: recusa em vez de cair em
  // `marketing` (Bug-021).
  await assertAgencyActor(user);
  return allowedSpacesFor(user);
}

/**
 * Espaço do agente: o do header, se for dele (senão 403); sem header, o
 * único que ele tem; com mais de um, o header é obrigatório (400) —
 * escolher por ele gravaria no espaço errado em silêncio.
 */
async function resolveAgentSpace(user: RequestPrincipal): Promise<SpaceId> {
  const allowed = allowedSpacesFor(user);
  if (allowed.length === 0) {
    throw new ForbiddenError("Este agente não tem nenhum espaço liberado.");
  }
  const requested = (await readRequestHeader(API_SPACE_HEADER))?.trim();
  if (requested) {
    if (isSpaceId(requested) && allowed.includes(requested)) return requested;
    throw new ForbiddenError("Espaço não liberado para este agente.");
  }
  if (allowed.length === 1) return allowed[0];
  throw new BadRequestError(
    `Informe o espaço no header X-LeadForge-Space (${allowed.join(", ")}).`,
  );
}

/**
 * ID do espaço ativo: o da aba (header), depois o do cookie, desde que
 * permitidos; senão o primeiro espaço autorizado (impede um colaborador de
 * forçar um espaço). O cookie é um só por navegador — sem o header da aba,
 * trocar de espaço numa aba fazia as outras gravarem no espaço novo
 * (Bug-009). Agente por chave: ver `resolveAgentSpace`.
 */
export async function getActiveSpaceId(): Promise<SpaceId> {
  const user = await getRequestPrincipal();
  // Rota liberada a tenant SaaS (I.3): espaço fixo do escopo; aba, cookie e
  // header do agente são ignorados.
  const scope = tenantScopeFor(user);
  if (scope) return scope.space;
  await assertAgencyActor(user);
  if (user?.via === "api-key") return resolveAgentSpace(user);
  const allowed = allowedSpacesFor(user);
  const fromTab = (await readRequestHeader(API_SPACE_HEADER))?.trim();
  if (isSpaceId(fromTab) && allowed.includes(fromTab)) return fromTab;
  const value = (await readRequestCookie(SPACE_COOKIE)) ?? undefined;
  if (isSpaceId(value) && allowed.includes(value)) return value;
  return allowed[0] ?? DEFAULT_SPACE;
}

/** Config completa do espaço ativo. */
export async function getActiveSpace(): Promise<SpaceConfig> {
  return getSpace(await getActiveSpaceId());
}
