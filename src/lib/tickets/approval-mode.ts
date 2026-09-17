/**
 * O ticket precisa de aval externo depois da triagem?
 *
 * Três modalidades, e a diferença entre elas é o ponto do módulo:
 *
 * - `LEGACY_EXPOSURE` — nenhuma configuração existe para o espaço. Vale o que
 *   sempre valeu: só o limite de exposição decide. É o que cumpre "preservar
 *   o comportamento anterior quando a configuração ainda não existir" — a
 *   ausência da LINHA é um estado, não um `false` disfarçado.
 * - `REQUIRED` — configurado para exigir. Todo ticket com cobrança passa pelo
 *   aprovador, mesmo abaixo do limite.
 * - `DISABLED` — configurado para dispensar. A triagem libera direto para a
 *   fila, e ninguém é acionado.
 *
 * Em NENHUMA das três um ticket sem cobrança vai ao aprovador. Bug de Beta ou
 * de garantia é gratuito por decisão interna já tomada; mandá-lo para
 * autorização pediria aval de um gasto que não existe, e abriria caminho para
 * alguém "aprovar" e a cobrança aparecer depois.
 *
 * Puro: recebe o estado, devolve a decisão. Quem grava é a triagem.
 */

import type { TicketApprovalMode, TicketBillingKind } from "@prisma/client";
// A regra de "coberto por projeto/garantia" mora em `project-link.ts` e é
// reaproveitada daqui — duplicá-la faria as duas divergirem no dia em que
// um novo tipo de gratuidade aparecesse.
import { isProjectCoveredBilling } from "./project-link";

export type { TicketApprovalMode };

/** A configuração do espaço, no mínimo que esta decisão precisa. */
export interface ApprovalModeSource {
  requireExternalApproval: boolean;
}

/**
 * Qual modalidade vale para o espaço AGORA.
 *
 * `null` (sem configuração) é deliberadamente distinto de `false`: quem nunca
 * configurou não escolheu dispensar aprovação — apenas não escolheu nada, e
 * mudar o comportamento dele em silêncio seria decidir por ele.
 */
export function resolveApprovalMode(
  config: ApprovalModeSource | null,
): TicketApprovalMode {
  if (!config) return "LEGACY_EXPOSURE";
  return config.requireExternalApproval ? "REQUIRED" : "DISABLED";
}

export interface ApprovalNeedInput {
  mode: TicketApprovalMode;
  billingKind: TicketBillingKind;
  /** A exposição projetada passou do limite? Só usado no modo legado. */
  exceedsExposureLimit: boolean;
}

export interface ApprovalNeed {
  /** O pedido vai ao aprovador externo? */
  requiresApproval: boolean;
  /** Para o histórico e para a tela explicarem a decisão. */
  reason:
    | "NO_CHARGE"
    | "REQUIRED_BY_CONFIG"
    | "DISABLED_BY_CONFIG"
    | "OVER_EXPOSURE_LIMIT"
    | "WITHIN_EXPOSURE_LIMIT";
}

/** Decide, sem tocar em banco nem em relógio. */
export function decideApprovalNeed(input: ApprovalNeedInput): ApprovalNeed {
  // 1. Sem cobrança, ninguém aprova nada — vale nas três modalidades.
  //    `PENDING` não entra aqui: a triagem ainda não decidiu a cobrança, e
  //    tratá-lo como gratuito liberaria execução sem decisão nenhuma.
  if (isProjectCoveredBilling(input.billingKind)) {
    return { requiresApproval: false, reason: "NO_CHARGE" };
  }
  if (input.billingKind === "NON_BILLABLE_OTHER") {
    return { requiresApproval: false, reason: "NO_CHARGE" };
  }

  switch (input.mode) {
    case "REQUIRED":
      return { requiresApproval: true, reason: "REQUIRED_BY_CONFIG" };
    case "DISABLED":
      return { requiresApproval: false, reason: "DISABLED_BY_CONFIG" };
    case "LEGACY_EXPOSURE":
      return input.exceedsExposureLimit
        ? { requiresApproval: true, reason: "OVER_EXPOSURE_LIMIT" }
        : { requiresApproval: false, reason: "WITHIN_EXPOSURE_LIMIT" };
  }
}

/** Texto para o histórico e para a tela — nunca um código cru. */
export const APPROVAL_REASON_LABELS: Record<ApprovalNeed["reason"], string> = {
  NO_CHARGE: "Sem cobrança: não precisa de autorização.",
  REQUIRED_BY_CONFIG:
    "O espaço exige aprovação externa para tickets faturáveis.",
  DISABLED_BY_CONFIG:
    "O espaço dispensa aprovação externa: liberado após a triagem.",
  OVER_EXPOSURE_LIMIT:
    "O valor projetado passa do limite de exposição em aberto.",
  WITHIN_EXPOSURE_LIMIT: "Dentro do limite de exposição em aberto.",
};

/**
 * O estado comercial que a triagem deve gravar.
 *
 * Mantém a semântica que já existia: `AWAITING_CLIENT_APPROVAL` trava a
 * execução, `READY` libera. A novidade é só QUEM decide entre os dois.
 */
export function triageOutcomeFor(
  need: ApprovalNeed,
): "READY" | "AWAITING_CLIENT_APPROVAL" {
  return need.requiresApproval ? "AWAITING_CLIENT_APPROVAL" : "READY";
}
