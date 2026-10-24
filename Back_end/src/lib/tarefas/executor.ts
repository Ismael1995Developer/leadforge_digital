/**
 * Quem EXECUTOU o tempo é decidido pelo servidor, nunca pelo corpo da
 * requisição. Identidade confiável: chave de API só existe para usuário
 * `kind = AI` (`request-principal.ts` recusa qualquer outro) — logo, chamada
 * por chave é AI. Não há identidade confiável para SYSTEM/MONITORING por
 * chave, então pedir esses valores por chave é RECUSADO (nunca reclassificado
 * em silêncio). Só a sessão de login escolhe o executor (omitido = HUMAN).
 */

import type { PrincipalVia } from "@backend/lib/auth/request-principal";
import { BadRequestError } from "@backend/lib/api-errors";

export type TimerExecutor = "HUMAN" | "AI" | "SYSTEM" | "MONITORING";

export function resolveTimerExecutor(
  via: PrincipalVia | undefined,
  requested: TimerExecutor | undefined,
): TimerExecutor {
  if (via === "api-key") {
    if (requested === "SYSTEM" || requested === "MONITORING") {
      throw new BadRequestError(
        "Chave de agente registra tempo como IA; executor SYSTEM/MONITORING não é aceito por chave.",
      );
    }
    return "AI";
  }
  return requested ?? "HUMAN";
}
