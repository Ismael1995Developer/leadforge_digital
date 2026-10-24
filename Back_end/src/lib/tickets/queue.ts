/**
 * Regras puras da fila e do SLA de início — 2C, etapa 2
 * (`docs/tickets-2c-fila-sla.md`). Sem Prisma, sem `Date.now()` implícito:
 * todo instante entra por parâmetro.
 *
 * Cinco peças, na ordem em que aparecem neste arquivo:
 *
 * 1. **Elegibilidade e instante de entrada** (seção 3.1) — reaproveita
 *    `isExecutionAllowed`/`executionBlockReason` (`./triage.ts`), a ÚNICA
 *    fonte de "liberado". Este módulo nunca reimplementa essa condição, só
 *    decide QUANDO ela passou a valer.
 * 2. **Ordenação** (seção 3.2) — urgência aprovada → prioridade técnica →
 *    sinal do solicitante → chegada → desempate estável. Ordem TOTAL: com
 *    `id` como último desempate, duas listas com os mesmos chamados sempre
 *    ordenam igual, em qualquer permutação de entrada.
 * 3. **Classe e prazo congelado** (seção 3.4, D1) — `addBusinessDays` de
 *    `./business-calendar.ts`, nunca as funções de exibição.
 * 4. **Estados do relógio** (seção 3.6).
 * 5. **Previsão de posição** (seção 3.3) — simulação NÃO vinculante, usa as
 *    funções de exibição de propósito (nunca é o prazo).
 *
 * **Prazo × exibição, a linha que este módulo nunca cruza:** qualquer coisa
 * que decida ou mude `slaStartDueAt` (o prazo congelado) usa só
 * `addBusinessDays` — que FALHA (`CalendarSearchExhaustedError`) em vez de
 * inventar uma data, e a falha é deixada subir, nunca engolida aqui. Só a
 * previsão de posição (não vinculante, "pode mudar") e o limiar de risco
 * (D19) usam `addBusinessMinutes`/`businessMinutesBetween`, que toleram
 * fallback silencioso porque não são promessa nenhuma.
 *
 * **Nunca libera execução por prazo vencido:** `slaStartDueAt` (o prazo) não
 * entra em nenhum cálculo de elegibilidade. Só `isExecutionAllowed`
 * (triagem, aprovação, adiamento) decide se o chamado pode ser atendido —
 * um chamado com o relógio `BREACHED` continua exatamente tão liberado ou
 * bloqueado quanto estava um segundo antes de vencer.
 */

import type {
  Priority,
  TicketBillingKind,
  TicketWorkImpact,
} from "@prisma/client";
import {
  executionBlockReason,
  isExecutionAllowed,
  type ExecutionState,
} from "./triage";
import { isProjectCoveredBilling } from "./project-link";
import {
  addBusinessDays,
  addBusinessMinutes,
  businessMinutesBetween,
  CalendarSearchExhaustedError,
  type BusinessWindow,
  type CalendarException,
} from "./business-calendar";

export { CalendarSearchExhaustedError };

/**
 * Único tenant que opera Tickets nesta fase — mesmo valor de
 * `TICKETS_TENANT_ID` (`Back_end/src/lib/tickets/scope.ts`), repetido aqui (não
 * importado) de propósito: `scope.ts` carrega Prisma/auth-guard, e este
 * módulo precisa continuar puro e testável sem banco. Uma string literal
 * repetida, não uma regra de negócio duplicada.
 */
export const TICKETS_TENANT_ID = "leadforge";

/** Condição 2 da seção 3.1 — encerrado não está em fila nenhuma. Exportado
 *  para `queue-entry.ts` aplicar a MESMA lista ao gravar a entrada, em vez de
 *  manter uma segunda cópia que pode divergir. */
export const EXCLUDED_QUEUE_STATUSES = new Set([
  "RESOLVED",
  "CLOSED",
  "CANCELLED",
]);

// ---------------------------------------------------------------------------
// 1. Elegibilidade e instante de entrada (seção 3.1)
// ---------------------------------------------------------------------------

/** Estado mínimo necessário para decidir SE e QUANDO um chamado entra na fila. */
export interface QueueEntryState {
  triageState: ExecutionState["triageState"];
  billingKind: TicketBillingKind;
  deferredUntil: Date | null;
  /** Fim da triagem (fato) — D2: referência quando não há bloqueio pendente. */
  triagedAt: Date | null;
  /** Decisão do aprovador externo (2B). */
  clientDecisionAt: Date | null;
  /** Decisão do vínculo com projeto — pode vir ANTES ou DEPOIS da triagem. */
  projectLinkDecisionAt: Date | null;
}

/** O mais tardio dos dois, tratando `null` como "não conta". */
function pickLater(a: Date | null, b: Date | null): Date | null {
  if (!a) return b;
  if (!b) return a;
  return a.getTime() >= b.getTime() ? a : b;
}

/**
 * Instante em que o chamado se tornou (ou se tornará) elegível — tabela 3.1
 * do planejamento, ponto a ponto. `null` = nunca ficou elegível com o estado
 * atual. Pode devolver uma data no FUTURO (adiamento — seção 3.1, "pode
 * estar no futuro").
 *
 * **D2, resolvido:** o retorno aqui É o "início efetivo do SLA". Coincide
 * com `triagedAt` (fim da triagem, a leitura literal da letra C) exatamente
 * quando não há aprovação nem adiamento pendente — nos demais casos, diverge
 * de propósito, porque o intervalo de espera não conta (ver cabeçalho do
 * módulo e `docs/tickets-2c-fila-sla.md`, seção 3.1).
 *
 * Não depende de `now`: é uma função do que já foi DECIDIDO (triagem,
 * aprovação, vínculo), nunca de quando alguém pergunta.
 */
export function resolveQueueEntryInstant(ticket: QueueEntryState): Date | null {
  const projectCovered = isProjectCoveredBilling(ticket.billingKind);

  switch (ticket.triageState) {
    case "PENDING_TRIAGE":
      return null;
    case "READY":
      // Cobre LEGACY_EXPOSURE/DISABLED abaixo do limite, cortesia
      // (NON_BILLABLE_OTHER) e Beta/garantia já vinculado antes da triagem —
      // todos chegam em READY sem distinção de billingKind. `pickLater` só
      // muda o resultado quando o vínculo foi decidido DEPOIS da triagem.
      return pickLater(ticket.triagedAt, ticket.projectLinkDecisionAt);
    case "APPROVED":
      return ticket.clientDecisionAt;
    case "AWAITING_CLIENT_APPROVAL":
    case "REJECTED":
      // Só chega aqui elegível se `isExecutionAllowed` também disser sim —
      // ou seja, só quando o vínculo tornou a cobrança inexistente DEPOIS da
      // triagem (`triageState` nunca é reescrito nestes dois casos).
      return projectCovered
        ? pickLater(ticket.triagedAt, ticket.projectLinkDecisionAt)
        : null;
    case "DEFERRED":
      // Duas rotas: (a) cobertura por projeto veio depois do adiamento — o
      // dinheiro deixou de importar, mesma regra dos dois casos acima; ou
      // (b) segue faturável e a entrada é a PRÓPRIA data do adiamento,
      // esteja ela no passado ou no futuro.
      return projectCovered
        ? pickLater(ticket.triagedAt, ticket.projectLinkDecisionAt)
        : ticket.deferredUntil;
  }
}

/** Estado completo para decidir membership + ordenação + relógio na LEITURA. */
export interface QueueTicketSnapshot extends QueueEntryState {
  id: string;
  tenantId: string;
  status: string;
  deletedAt: Date | null;
  taskStartedAt: Date | null;
  /**
   * `Ticket.queueEnteredAt` PERSISTIDO (a partir da etapa 3/4) — `null`
   * significa "ainda não elegível" OU "legado, anterior à 2C". As duas
   * situações só se distinguem reavaliando `resolveQueueEntryInstant` ao
   * vivo (ver `resolveEffectiveQueueEntry`).
   */
  persistedEnteredAt: Date | null;
}

export interface EffectiveQueueEntry {
  /** `null` = não está e nunca esteve na fila com o estado atual. */
  enteredAt: Date | null;
  /**
   * `true` só quando `persistedEnteredAt` existia: só aí há `slaStartDueAt`
   * CONGELADO para comparar (D16 — legado nunca ganha SLA retroativo, sem
   * backfill).
   */
  hasSlaData: boolean;
}

/**
 * Reconcilia o campo persistido com a regra viva (D16, sem backfill): usa
 * `persistedEnteredAt` quando existe (é o congelado, autoritativo para
 * SLA); sem ele, recalcula ao vivo só para saber SE e QUANDO o chamado
 * entraria — a fila mostra a posição, mas `hasSlaData` fica falso (relógio
 * `NO_SLA`, nunca um prazo inventado por reconstrução).
 */
export function resolveEffectiveQueueEntry(
  ticket: QueueTicketSnapshot,
): EffectiveQueueEntry {
  if (ticket.persistedEnteredAt) {
    return { enteredAt: ticket.persistedEnteredAt, hasSlaData: true };
  }
  return { enteredAt: resolveQueueEntryInstant(ticket), hasSlaData: false };
}

/**
 * O chamado está na fila NO INSTANTE `now`? As 5 condições da seção 3.1,
 * ponto a ponto — reavaliando `isExecutionAllowed` AO VIVO (condição 3, não
 * só uma vez na entrada): se um fluxo futuro voltar a travar um chamado
 * liberado, esta função o tira da fila sozinha, sem precisar de registro
 * para desfazer.
 */
export function isTicketInQueueAt(
  ticket: QueueTicketSnapshot,
  now: Date,
): boolean {
  if (ticket.tenantId !== TICKETS_TENANT_ID) return false; // condição 1
  if (ticket.deletedAt) return false; // condição 1
  if (EXCLUDED_QUEUE_STATUSES.has(ticket.status)) return false; // condição 2
  if (ticket.taskStartedAt) return false; // condição 5 — já em atendimento

  const { enteredAt } = resolveEffectiveQueueEntry(ticket);
  if (!enteredAt || enteredAt.getTime() > now.getTime()) return false; // condição 4

  // Condição 3 — a MESMA função da trava da Task, sem reimplementar.
  return isExecutionAllowed(
    {
      triageState: ticket.triageState,
      billingKind: ticket.billingKind,
      deferredUntil: ticket.deferredUntil,
    },
    now,
  );
}

/** Motivo do bloqueio (para o selo `BLOCKED`) ou `null` se liberado — mesma
 *  função de `triage.ts`, reexportada com o nome que a fila usa na leitura. */
export function queueBlockReason(
  ticket: QueueEntryState,
  now: Date,
): string | null {
  return executionBlockReason(
    {
      triageState: ticket.triageState,
      billingKind: ticket.billingKind,
      deferredUntil: ticket.deferredUntil,
    },
    now,
  );
}

// ---------------------------------------------------------------------------
// 2. Ordenação (seção 3.2)
// ---------------------------------------------------------------------------

/** Chamado já confirmado na fila (`enteredAt` não é mais nulo). */
export interface QueueOrderInput {
  id: string;
  /** Prioridade GRAVADA pela equipe (triagem/alteração) — "urgência
   *  aprovada" (nível 1) e "prioridade técnica" (nível 2) são o MESMO campo:
   *  o enum já ordena URGENT antes de HIGH/MEDIUM/LOW. */
  priority: Priority;
  workImpact: TicketWorkImpact | null;
  priorityRequested: Priority | null;
  /** `resolveEffectiveQueueEntry(...).enteredAt` — precondição: não nulo,
   *  porque só chamados JÁ na fila (`isTicketInQueueAt` true) são ordenados. */
  enteredAt: Date;
  protocolYear: number | null;
  protocolSeq: number | null;
  number: number;
}

const PRIORITY_RANK: Record<Priority, number> = {
  URGENT: 0,
  HIGH: 1,
  MEDIUM: 2,
  LOW: 3,
};
const WORK_IMPACT_RANK: Record<TicketWorkImpact, number> = {
  BLOCKED: 0,
  LIMITED: 1,
  CAN_WAIT: 2,
};
const NO_WORK_IMPACT_RANK = 3;
const NO_PRIORITY_REQUESTED_RANK = 4;

/** Comparação numérica com nulos SEMPRE por último, nas duas direções. */
function compareNullableAscending(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
}

/**
 * Comparador de ORDEM TOTAL da fila (seção 3.2) — 5 níveis, o último sempre
 * `id`. Ordem total: para dois chamados quaisquer com `id` diferente, o
 * resultado nunca é 0 — por isso a mesma lista ordena IGUAL não importa a
 * ordem de entrada (prova: `queue.test.ts`, permutações).
 */
export function compareQueueOrder(
  a: QueueOrderInput,
  b: QueueOrderInput,
): number {
  const priorityDiff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
  if (priorityDiff !== 0) return priorityDiff;

  const impactDiff =
    (a.workImpact ? WORK_IMPACT_RANK[a.workImpact] : NO_WORK_IMPACT_RANK) -
    (b.workImpact ? WORK_IMPACT_RANK[b.workImpact] : NO_WORK_IMPACT_RANK);
  if (impactDiff !== 0) return impactDiff;

  const requestedDiff =
    (a.priorityRequested
      ? PRIORITY_RANK[a.priorityRequested]
      : NO_PRIORITY_REQUESTED_RANK) -
    (b.priorityRequested
      ? PRIORITY_RANK[b.priorityRequested]
      : NO_PRIORITY_REQUESTED_RANK);
  if (requestedDiff !== 0) return requestedDiff;

  const enteredDiff = a.enteredAt.getTime() - b.enteredAt.getTime();
  if (enteredDiff !== 0) return enteredDiff;

  const yearDiff = compareNullableAscending(a.protocolYear, b.protocolYear);
  if (yearDiff !== 0) return yearDiff;
  const seqDiff = compareNullableAscending(a.protocolSeq, b.protocolSeq);
  if (seqDiff !== 0) return seqDiff;
  const numberDiff = a.number - b.number;
  if (numberDiff !== 0) return numberDiff;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Fila ordenada — nunca muta o array de entrada. */
export function sortQueue<T extends QueueOrderInput>(
  tickets: readonly T[],
): T[] {
  return [...tickets].sort(compareQueueOrder);
}

// ---------------------------------------------------------------------------
// 3. Classe e prazo congelado (seção 3.4, D1)
// ---------------------------------------------------------------------------

export type SlaClass = "STANDARD" | "URGENT";

/** `priority = URGENT` decide a classe — a mesma prioridade gravada pela
 *  equipe que decide a ordem (nível 1/2 da seção 3.2), sem regra paralela. */
export function resolveSlaClass(priority: Priority): SlaClass {
  return priority === "URGENT" ? "URGENT" : "STANDARD";
}

/** D1: urgente D+1, padrão D+3 — vem de `TicketQueueSettings` (etapa 3), não
 *  hardcoded aqui, para uma mudança de meta não exigir alterar este módulo. */
export interface SlaTargets {
  urgentBusinessDays: number;
  standardBusinessDays: number;
}

function targetBusinessDays(slaClass: SlaClass, targets: SlaTargets): number {
  return slaClass === "URGENT"
    ? targets.urgentBusinessDays
    : targets.standardBusinessDays;
}

/**
 * Prazo de início congelado — `enteredAt + meta da classe`, em DIAS úteis
 * (D1), pelo calendário `window`/`exceptions` DAQUELE momento (o chamador é
 * quem lê o calendário atual e o snapshot fica com o valor computado aqui).
 *
 * Usa só `addBusinessDays` — nunca `addBusinessMinutes`. Propaga
 * `CalendarSearchExhaustedError` sem capturar: um calendário sem dia útil
 * alcançável tem que falhar a transação que grava o prazo, nunca produzir um
 * `slaStartDueAt` inventado.
 */
export function computeSlaStartDueAt(
  enteredAt: Date,
  slaClass: SlaClass,
  window: BusinessWindow,
  exceptions: readonly CalendarException[],
  targets: SlaTargets,
): Date {
  return addBusinessDays(
    enteredAt,
    targetBusinessDays(slaClass, targets),
    window,
    exceptions,
  );
}

/**
 * Reclassificação (prioridade alterada DEPOIS da entrada) — seção 3.4:
 *
 * - indo PARA urgente: `min(prazo atual, agora + meta urgente)` — nunca
 *   atrasa o chamado por virar urgente, só pode antecipar;
 * - saindo de urgente: MANTÉM o prazo (D10) — a promessa feita não piora
 *   sozinha só porque a prioridade caiu;
 * - sem troca de classe (padrão↔padrão ou urgente↔urgente, mesmo com a
 *   prioridade técnica mudando dentro da mesma classe): prazo intacto.
 *
 * Só recalcula (chama `addBusinessDays`, que pode lançar) no caso "indo para
 * urgente" — os outros dois nunca tocam o calendário.
 */
export function reclassifySlaDeadline(input: {
  previousClass: SlaClass;
  newPriority: Priority;
  currentDueAt: Date;
  now: Date;
  window: BusinessWindow;
  exceptions: readonly CalendarException[];
  targets: SlaTargets;
}): { slaClass: SlaClass; slaStartDueAt: Date } {
  const newClass = resolveSlaClass(input.newPriority);
  const becameUrgent =
    newClass === "URGENT" && input.previousClass !== "URGENT";

  if (!becameUrgent) {
    // Saindo de urgente, ou sem troca de classe nenhuma: prazo mantido.
    return { slaClass: newClass, slaStartDueAt: input.currentDueAt };
  }

  const urgentDueAt = addBusinessDays(
    input.now,
    input.targets.urgentBusinessDays,
    input.window,
    input.exceptions,
  );
  const slaStartDueAt =
    urgentDueAt.getTime() < input.currentDueAt.getTime()
      ? urgentDueAt
      : input.currentDueAt;
  return { slaClass: "URGENT", slaStartDueAt };
}

// ---------------------------------------------------------------------------
// 4. Estados do relógio (seção 3.6)
// ---------------------------------------------------------------------------

export type QueueClockState =
  | "BLOCKED"
  | "SCHEDULED"
  | "NO_SLA"
  | "ON_TIME"
  | "AT_RISK"
  | "BREACHED"
  | "MET"
  | "MISSED";

/** Limiar "em risco" (D19): 25% da meta restante, inclusive. */
const AT_RISK_RATIO_THRESHOLD = 0.25;

/**
 * Proporção do prazo restante, em minutos ÚTEIS — só para o limiar de risco
 * (D19) e para "tempo restante" exibido. Usa `businessMinutesBetween`
 * (exibição, fallback silencioso) de propósito: não é o prazo, é sobre o
 * prazo já congelado.
 *
 * `null` quando o alvo é ≤ 0 minutos (entrada e prazo praticamente juntos —
 * trata como risco máximo, não como divisão por zero).
 */
export function computeSlaRiskRatio(
  enteredAt: Date,
  slaStartDueAt: Date,
  now: Date,
  window: BusinessWindow,
  exceptions: readonly CalendarException[] = [],
): number {
  const target = businessMinutesBetween(
    enteredAt,
    slaStartDueAt,
    window,
    exceptions,
  );
  if (target <= 0) return 0;
  const remaining = businessMinutesBetween(
    now,
    slaStartDueAt,
    window,
    exceptions,
  );
  return remaining / target;
}

export interface QueueClockInput {
  now: Date;
  /** `isExecutionAllowed` reavaliado NO INSTANTE `now` — nunca o prazo. */
  isExecutionAllowedNow: boolean;
  enteredAt: Date | null;
  hasSlaData: boolean;
  taskStartedAt: Date | null;
  /** Só existe quando `hasSlaData`. */
  slaStartDueAt: Date | null;
  /** `computeSlaRiskRatio(...)` — só relevante sem `taskStartedAt`. */
  riskRatio: number | null;
  /** Saída da simulação de posição (seção 3.3): a previsão de início deste
   *  chamado specific cai depois do prazo congelado. */
  predictedStartAfterDeadline: boolean;
}

/**
 * Estado visual do relógio de início (seção 3.6) — função pura, no formato
 * de `triageSlaView` (`triage.ts`). A ordem dos `if`s é a PRECEDÊNCIA da
 * tabela: bloqueio > agendado > sem SLA > já iniciado > comparação de prazo.
 *
 * `BREACHED` é só sobre o relógio parado — nunca libera nem bloqueia
 * execução (isso é só `isExecutionAllowedNow`, ver cabeçalho do módulo).
 */
export function resolveQueueClockState(
  input: QueueClockInput,
): QueueClockState {
  if (!input.isExecutionAllowedNow) return "BLOCKED";
  if (input.enteredAt && input.enteredAt.getTime() > input.now.getTime()) {
    return "SCHEDULED";
  }
  if (!input.hasSlaData || !input.slaStartDueAt) return "NO_SLA";

  if (input.taskStartedAt) {
    return input.taskStartedAt.getTime() <= input.slaStartDueAt.getTime()
      ? "MET"
      : "MISSED";
  }

  if (input.now.getTime() >= input.slaStartDueAt.getTime()) return "BREACHED";

  const atRiskByTime =
    input.riskRatio !== null && input.riskRatio <= AT_RISK_RATIO_THRESHOLD;
  if (atRiskByTime || input.predictedStartAfterDeadline) return "AT_RISK";

  return "ON_TIME";
}

// ---------------------------------------------------------------------------
// 5. Previsão de posição (seção 3.3) — NÃO vinculante, só exibição
// ---------------------------------------------------------------------------

export interface InProgressLane {
  /** Minutos estimados restantes (`estimatedMinutes − trackedSeconds/60`,
   *  já calculado pelo chamador — `max(0, …)` incluso). */
  balanceMinutes: number;
}

export interface QueueSimulationTicket {
  id: string;
  estimatedMinutes: number | null;
}

export interface QueuePositionResult {
  id: string;
  /** 1-indexado. */
  position: number;
  predictedStartAt: Date;
}

/**
 * Instante em que `at` já está dentro do expediente — versão SILENCIOSA
 * (nunca lança), só para a previsão. `addBusinessMinutes(at, 0, …)` já
 * resolve isso: o primeiro passo dela é achar a próxima abertura; somar
 * zero minutos devolve exatamente esse instante. Não usa
 * `nextBusinessInstant` (que agora LANÇA em `business-calendar.ts`,
 * reservado para quem decide o prazo) — a previsão nunca deve derrubar a
 * leitura da fila por causa de um calendário mal configurado.
 */
function silentNextOpenInstant(
  at: Date,
  window: BusinessWindow,
  exceptions: readonly CalendarException[],
): Date {
  return addBusinessMinutes(at, 0, window, exceptions);
}

/**
 * Simulação determinística de início — seção 3.3. `orderedQueue` já deve vir
 * ordenada (`sortQueue`). `P` frentes: as ocupadas por `inProgress` liberam
 * quando o saldo estimado se esgota; as vazias (`P` maior que
 * `inProgress.length`) já começam livres. Cada chamado da fila ocupa a
 * frente mais cedo por `estimatedMinutes` — nulo tratado como 0 (chamado sem
 * estimativa não trava a simulação dos demais).
 *
 * Só exibição: usa `addBusinessMinutes`/`silentNextOpenInstant`
 * (fallback silencioso) de propósito — "pode mudar com novas prioridades,
 * não é um prazo garantido" (seção 3.3). Nunca lança.
 */
export function simulateQueueStarts(
  orderedQueue: readonly QueueSimulationTicket[],
  inProgress: readonly InProgressLane[],
  now: Date,
  window: BusinessWindow,
  exceptions: readonly CalendarException[],
  parallelism: number,
): QueuePositionResult[] {
  const laneFreeAtMs: number[] = inProgress.map((lane) =>
    addBusinessMinutes(now, lane.balanceMinutes, window, exceptions).getTime(),
  );
  while (laneFreeAtMs.length < Math.max(1, parallelism)) {
    laneFreeAtMs.push(now.getTime());
  }

  const results: QueuePositionResult[] = [];
  orderedQueue.forEach((ticket, index) => {
    let earliestLane = 0;
    for (let i = 1; i < laneFreeAtMs.length; i++) {
      if (laneFreeAtMs[i] < laneFreeAtMs[earliestLane]) earliestLane = i;
    }
    const startAt = silentNextOpenInstant(
      new Date(laneFreeAtMs[earliestLane]),
      window,
      exceptions,
    );
    results.push({
      id: ticket.id,
      position: index + 1,
      predictedStartAt: startAt,
    });
    laneFreeAtMs[earliestLane] = addBusinessMinutes(
      startAt,
      ticket.estimatedMinutes ?? 0,
      window,
      exceptions,
    ).getTime();
  });
  return results;
}
