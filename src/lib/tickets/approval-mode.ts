/**
 * O ticket precisa de aval externo depois da triagem?
 *
 * Duas perguntas diferentes, e confundi-las foi o erro que esta versão
 * conserta:
 *
 * 1. **Autorização FINANCEIRA** — o valor projetado passa do limite de
 *    exposição em aberto. É regra da casa sobre dinheiro; nenhuma
 *    configuração de espaço a dispensa.
 * 2. **Aprovação OPERACIONAL** — o espaço quer (ou não) que todo chamado
 *    faturável passe pelo solicitante antes de entrar na fila. É preferência
 *    de fluxo, e por isso é configurável.
 *
 * A (1) vem antes da (2) e vence. `DISABLED` dispensa a aprovação
 * operacional e só ela: um chamado acima do limite continua parado esperando
 * autorização, porque quem configurou o espaço estava dizendo "não quero
 * pedir aval para cada serviço", não "desligue o controle de exposição".
 *
 * As três modalidades operacionais:
 *
 * - `LEGACY_EXPOSURE` — nenhuma configuração existe para o espaço. Vale o que
 *   sempre valeu: só o limite decide. É o que cumpre "preservar o
 *   comportamento anterior quando a configuração ainda não existir" — a
 *   ausência da LINHA é um estado, não um `false` disfarçado.
 * - `REQUIRED` — todo ticket com cobrança passa pelo aprovador, mesmo abaixo
 *   do limite.
 * - `DISABLED` — abaixo do limite, a triagem libera direto para a fila.
 *
 * Em NENHUMA das três um ticket sem cobrança vai ao aprovador. Bug de Beta ou
 * de garantia é gratuito por decisão interna já tomada; mandá-lo para
 * autorização pediria aval de um gasto que não existe, e abriria caminho para
 * alguém "aprovar" e a cobrança aparecer depois. Sem cobrança também não há
 * exposição a limitar — por isso a gratuidade é checada antes de tudo.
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
  /**
   * A exposição projetada passou do limite?
   *
   * Vale nas TRÊS modalidades, não só no legado: é o gate financeiro, e
   * qualquer outra regra obrigatória de dinheiro que apareça depois entra
   * aqui, junto desta — nunca dentro do `switch` de modalidade, que é
   * dispensável por configuração.
   */
  exceedsExposureLimit: boolean;
}

/**
 * Que natureza de autorização está travando o chamado.
 *
 * Existe porque o e-mail e a tela precisam dizer a coisa certa: um chamado
 * num espaço com aprovação DESATIVADA que mesmo assim está parado não pode
 * ser anunciado como liberado, e o motivo dele não é o fluxo do espaço — é
 * dinheiro.
 */
export type ApprovalKind = "NONE" | "OPERATIONAL" | "FINANCIAL";

export interface ApprovalNeed {
  /** O pedido vai ao aprovador externo? */
  requiresApproval: boolean;
  /** Financeira (não dispensável) ou operacional (configurável). */
  kind: ApprovalKind;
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
  //    Também não há exposição a limitar num serviço que não será cobrado,
  //    e por isso esta checagem vem ANTES do gate financeiro.
  if (isProjectCoveredBilling(input.billingKind)) {
    return { requiresApproval: false, kind: "NONE", reason: "NO_CHARGE" };
  }
  if (input.billingKind === "NON_BILLABLE_OTHER") {
    return { requiresApproval: false, kind: "NONE", reason: "NO_CHARGE" };
  }

  // 2. Gate FINANCEIRO, antes e acima da modalidade do espaço. Desativar a
  //    aprovação externa é escolha sobre o FLUXO de atendimento; o limite de
  //    exposição em aberto é controle sobre DINHEIRO, e nenhuma das duas
  //    substitui a outra. Deixar o `switch` abaixo decidir primeiro faria
  //    `DISABLED` virar um jeito silencioso de desligar o limite.
  if (input.exceedsExposureLimit) {
    return {
      requiresApproval: true,
      kind: "FINANCIAL",
      reason: "OVER_EXPOSURE_LIMIT",
    };
  }

  // 3. Dentro do limite: agora sim a modalidade operacional do espaço decide.
  switch (input.mode) {
    case "REQUIRED":
      return {
        requiresApproval: true,
        kind: "OPERATIONAL",
        reason: "REQUIRED_BY_CONFIG",
      };
    case "DISABLED":
      return {
        requiresApproval: false,
        kind: "NONE",
        reason: "DISABLED_BY_CONFIG",
      };
    case "LEGACY_EXPOSURE":
      return {
        requiresApproval: false,
        kind: "NONE",
        reason: "WITHIN_EXPOSURE_LIMIT",
      };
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
    "O valor projetado passa do limite de exposição em aberto, e essa autorização é obrigatória mesmo onde a aprovação externa está desativada.",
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
