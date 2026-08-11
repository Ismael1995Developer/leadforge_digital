/**
 * Guarda de transição de status do job — usada pelos endpoints de callback
 * (`jobs/:id/published|failed`) pra rejeitar eventos fora de ordem (job já
 * concluído, callback duplicado/atrasado de uma tentativa superada). O claim
 * atômico em si (repository.ts, `$queryRaw ... WHERE status='AGENDADO'`) já
 * impede reivindicar duas vezes — esta função valida a MESMA regra do lado
 * da aplicação, pra dar um erro claro (409) em vez de silenciosamente aceitar.
 */

import type { SocialPublicationJobStatusValue } from "./aggregate";

export type JobTransitionEvent = "claim" | "published" | "failed";

export function canTransitionJobStatus(
  current: SocialPublicationJobStatusValue,
  event: JobTransitionEvent,
): boolean {
  switch (event) {
    case "claim":
      // Só um job AGENDADO pode ser reivindicado — reclamar de novo um job já
      // PROCESSANDO/PUBLICADO/FALHA é exatamente o que previne o duplo-claim
      // (cenários 3 e 4) e o reprocesso de job concluído (cenário 11).
      return current === "AGENDADO";
    case "published":
    case "failed":
      // Só um job PROCESSANDO (isto é, já reivindicado) pode ser confirmado
      // ou marcado como falho — um callback pra um job ainda AGENDADO (nunca
      // reivindicado) ou já PUBLICADO/FALHA (callback duplicado/atrasado) é
      // rejeitado.
      return current === "PROCESSANDO";
    default:
      return false;
  }
}
