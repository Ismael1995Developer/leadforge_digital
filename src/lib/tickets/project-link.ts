/**
 * Regras PURAS do vínculo chamado ↔ projeto (MyFamily Fase C1).
 *
 * É aqui que se decide quando um chamado é gratuito — a pergunta mais
 * sensível do módulo. Por isso mora numa função pura, testável sem banco, em
 * vez de espalhada por rota e repositório.
 *
 * A regra em uma frase: consertar o que já entregamos é por nossa conta;
 * fazer algo novo é faturável. "Já entregamos" quer dizer Beta em andamento
 * ou garantia válida — nada antes disso.
 */

import type {
  ProjectPlanStageCode,
  TicketBillingKind,
  TicketWorkKind,
} from "@prisma/client";

/**
 * Projeção booleana de `billingKind`, para a soma de exposição, que precisa
 * de um campo barato no índice. NUNCA escreva um sem o outro — é esta função
 * que mantém os dois coerentes, e há teste provando que não divergem.
 */
export function billableFromKind(kind: TicketBillingKind): boolean | null {
  if (kind === "PENDING") return null; // ainda não decidido ≠ cortesia
  return kind === "BILLABLE";
}

/** Os dois campos de faturabilidade, sempre juntos. */
export function billingFieldsFor(kind: TicketBillingKind): {
  billingKind: TicketBillingKind;
  billable: boolean | null;
} {
  return { billingKind: kind, billable: billableFromKind(kind) };
}

export interface ClassifyBillingInput {
  workKind: TicketWorkKind | null;
  /** Etapa do projeto no momento em que o vínculo foi aprovado. */
  stageCodeAtLink: ProjectPlanStageCode | null;
  /** Vínculo com projeto de fato aprovado por alguém de dentro. */
  linkApproved: boolean;
  /** Garantia do projeto ainda válida agora. */
  warrantyActive: boolean;
  /** O que a triagem decidiria se não houvesse projeto envolvido. */
  fallback: "BILLABLE" | "NON_BILLABLE_OTHER";
}

/**
 * Faturabilidade final do chamado.
 *
 * MELHORIA é sempre faturável — inclusive dentro dos 30 dias de garantia.
 * Garantia cobre defeito no que foi entregue, não escopo novo pedido depois;
 * tratar melhoria como gratuita por estar "dentro do prazo" transformaria a
 * garantia num passe livre para crescer o projeto sem contrato.
 *
 * Sem vínculo aprovado nada disso se aplica: vale a decisão da triagem. Um
 * pedido de vínculo apenas SOLICITADO (texto do formulário) não concede
 * gratuidade nenhuma — se concedesse, bastaria escrever o nome de um projeto
 * no formulário público para não pagar.
 */
export function classifyTicketBilling(
  input: ClassifyBillingInput,
): TicketBillingKind {
  if (!input.linkApproved || input.workKind == null) {
    return input.fallback;
  }
  if (input.workKind === "IMPROVEMENT") return "BILLABLE";

  // BUG com vínculo aprovado: onde ele caiu decide quem paga.
  if (input.stageCodeAtLink === "BETA") return "NON_BILLABLE_PROJECT";
  if (input.stageCodeAtLink === "WARRANTY" && input.warrantyActive) {
    return "NON_BILLABLE_WARRANTY";
  }
  // Bug fora de Beta e fora de garantia válida é trabalho novo.
  return input.fallback;
}

// ---------------------------------------------------------------------------
// Reserva de correção do Beta
// ---------------------------------------------------------------------------

export interface BetaReserve {
  /** `ProjectPlanStage(BETA).estimatedMinutes` — a reserva aprovada. */
  reserveMinutes: number;
  /** Horas REAIS já gastas em bugs do Beta, em minutos. */
  usedMinutes: number;
  /** Nunca negativo: excedente aparece em `overflowMinutes`. */
  remainingMinutes: number;
  /** Quanto passou da reserva (0 quando ainda cabe). */
  overflowMinutes: number;
  exhausted: boolean;
}

/**
 * Saldo da reserva a partir das horas REAIS (`trackedSeconds`), nunca de uma
 * soma guardada em coluna: total redundante divergiria do primeiro
 * lançamento de tempo corrigido.
 *
 * `remainingMinutes` nunca fica negativo e o excedente é campo próprio — um
 * "restante: -90min" seria lido como saldo por quem olhasse rápido.
 */
export function betaReserveBalance(input: {
  reserveMinutes: number | null;
  bugTrackedSeconds: number;
}): BetaReserve {
  const reserveMinutes = input.reserveMinutes ?? 0;
  const usedMinutes = Math.round(input.bugTrackedSeconds / 60);
  const diff = reserveMinutes - usedMinutes;
  return {
    reserveMinutes,
    usedMinutes,
    remainingMinutes: diff > 0 ? diff : 0,
    overflowMinutes: diff < 0 ? -diff : 0,
    exhausted: diff <= 0,
  };
}

/**
 * A estimativa deste bug novo cabe no que sobrou da reserva?
 *
 * Quando não cabe, devolve `complementaryHoursRequired` — um MARCADOR, não
 * uma cobrança. Transformar o excedente em faturável automaticamente seria
 * cobrar sem ninguém aprovar; a aprovação de horas complementares é fase
 * própria.
 */
export function checkBugAgainstReserve(input: {
  reserve: BetaReserve;
  estimatedMinutes: number;
}): { complementaryHoursRequired: boolean; overflowMinutes: number } {
  const overflow = input.estimatedMinutes - input.reserve.remainingMinutes;
  return {
    complementaryHoursRequired: overflow > 0,
    overflowMinutes: overflow > 0 ? overflow : 0,
  };
}
