/**
 * Guarda de transição de status do ProspectScrapeJob — mesmo papel de
 * `social-publications/job-transitions.ts`: o claim atômico e as rotas de
 * callback já impedem a transição inválida a nível de SQL/repositório; esta
 * função valida a MESMA regra do lado da aplicação para dar um erro claro
 * (409) em vez de mascarar callback fora de ordem (worker duplicado,
 * reaper e callback concorrendo, etc.).
 */

import type { ProspectScrapeJobStatus } from "@prisma/client";

export type ScrapeJobTransitionEvent = "claim" | "complete" | "fail" | "cancel";

export function canTransitionScrapeJobStatus(
  current: ProspectScrapeJobStatus,
  event: ScrapeJobTransitionEvent,
): boolean {
  switch (event) {
    case "claim":
      // Só um job AGENDADO pode ser reivindicado.
      return current === "AGENDADO";
    case "complete":
    case "fail":
      // Só um job já reivindicado (PROCESSANDO) pode ser confirmado ou
      // marcado como falho — callback pra job nunca reivindicado ou já
      // concluído/cancelado é rejeitado (duplicado/atrasado).
      return current === "PROCESSANDO";
    case "cancel":
      // Cancelamento pode ser pedido antes do claim (job nem começou) ou
      // durante a execução (worker confere no próximo heartbeat). Job já
      // terminal não cancela mais nada.
      return current === "AGENDADO" || current === "PROCESSANDO";
    default:
      return false;
  }
}
