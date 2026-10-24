/**
 * Tudo que acontece DEPOIS de uma OS ser efetivamente criada.
 *
 * Um único ponto de entrada, chamado só pelo caminho que cria o chamado
 * (`POST /api/chamados`). Isso é o que garante "não avisar na criação de
 * rascunho": rascunho vive no navegador (`draft.ts`, `localStorage`) e nunca
 * chega ao servidor, então não existe linha de `Ticket` — e sem linha, nada
 * aqui roda.
 *
 * As duas ações são independentes e nenhuma delas pode derrubar a OS, a outra
 * ação ou a resposta ao solicitante:
 *
 * - o e-mail à equipe (com o desfecho gravado e reenvio possível);
 * - a notificação na plataforma (sino, contador, aviso na tela).
 *
 * Nunca lança. O que der errado vira registro, não exceção.
 */

import { logWarn } from "@backend/lib/observability/logger";
import { deliverOpeningEmail, type OpeningEmailOutcome } from "./opening-email";
import { notifyTicketTeamSafe, type TicketNotifyResult } from "./notifications";

export interface TicketOpenedResult {
  email: OpeningEmailOutcome | null;
  notified: TicketNotifyResult | null;
}

export async function runTicketOpenedSideEffects(
  ticketId: string,
): Promise<TicketOpenedResult> {
  let email: OpeningEmailOutcome | null = null;
  try {
    email = await deliverOpeningEmail(ticketId, { trigger: "CREATE" });
  } catch (error) {
    await logWarn({
      scope: "tickets-abertura",
      action: "falha-inesperada",
      message: "O aviso de abertura da OS falhou de forma inesperada.",
      error,
      metadata: { ticketId },
    }).catch(() => undefined);
  }

  const notified = await notifyTicketTeamSafe(ticketId, { kind: "opened" });
  return { email, notified };
}
