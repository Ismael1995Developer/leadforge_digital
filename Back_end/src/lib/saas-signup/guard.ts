/**
 * Bug-021 — o isolamento da conta do cadastro (Free) num ponto só.
 *
 * `signupSessionBlocksAgencyTenant` diz se a conta é de cadastro e ainda sem
 * vínculo com tenant. Este módulo transforma isso em recusa (403) e memoriza
 * a resposta por requisição: guard do Nest, tenant e espaço perguntam a mesma
 * coisa várias vezes e não devem somar consultas.
 *
 * Fica à parte de `isolation.ts` porque o login (`Front_End/src/auth.ts`)
 * importa `isolation.ts`, e este módulo depende do contexto da requisição.
 */

import { ForbiddenError } from "@backend/lib/api-errors";
import {
  activeRequestContext,
  type RequestContextSource,
} from "@backend/lib/auth/request-context";
import { signupSessionBlocksAgencyTenant } from "./isolation";

export const AGENCY_BLOCKED_MESSAGE =
  "Esta conta não acessa os módulos da agência.";

const porRequisicao = new WeakMap<
  RequestContextSource,
  Map<string, Promise<boolean>>
>();

/** Consulta (e memoriza, quando há contexto de requisição) o bloqueio. */
async function bloqueada(userId: string): Promise<boolean> {
  const ctx = activeRequestContext();
  if (!ctx) return signupSessionBlocksAgencyTenant(userId);
  let mapa = porRequisicao.get(ctx);
  if (!mapa) {
    mapa = new Map();
    porRequisicao.set(ctx, mapa);
  }
  let pendente = mapa.get(userId);
  if (!pendente) {
    pendente = signupSessionBlocksAgencyTenant(userId);
    mapa.set(userId, pendente);
    // Falha de banco não pode ficar memorizada como resposta.
    pendente.catch(() => mapa.delete(userId));
  }
  return pendente;
}

/**
 * Lança 403 quando o principal é sessão de conta do cadastro sem vínculo.
 * Chave de API de agente e conta de agência/legada passam. Falha de leitura
 * propaga (a requisição falha fechada, nunca abre).
 */
export async function assertNotSignupAccount(
  principal: { id?: string; via?: string } | null | undefined,
): Promise<void> {
  if (!principal?.id || principal.via !== "session") return;
  if (await bloqueada(principal.id)) {
    throw new ForbiddenError(AGENCY_BLOCKED_MESSAGE);
  }
}
