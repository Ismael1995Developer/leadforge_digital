/**
 * Leitura da fila — 2C, etapa 6 (`docs/tickets-2c-fila-sla.md`, seções 3.1,
 * 3.2, 3.3, 3.6). Nada é gravado aqui: a fila é DERIVADA na leitura, nunca
 * uma posição persistida (seção 5 do planejamento).
 *
 * Duas entradas:
 *
 * - `listTicketQueue(now?)` — a fila do espaço ativo: só quem está
 *   `isTicketInQueueAt` NESTE instante, ordenado, com posição e previsão.
 *   Um chamado em atendimento (`Task.startedAt` preenchido) nunca aparece
 *   aqui — é exatamente a condição 5 de `isTicketInQueueAt`
 *   (`./queue.ts`) — mas ainda ocupa uma FRENTE na simulação de previsão
 *   dos que faltam (seção 3.3).
 * - `getTicketQueueBlock(ticket, now?)` — o bloco "Fila e SLA" de UM
 *   chamado específico, para o detalhe (`getTicket`). Cobre os 8 estados do
 *   relógio (seção 3.6), inclusive os que `listTicketQueue` nunca produz
 *   (`BLOCKED`, `SCHEDULED`, `MET`, `MISSED` — só fazem sentido fora da fila
 *   viva). Só monta o contexto da fila quando o chamado REALMENTE está nela
 *   agora — nos outros casos, computa sozinho, mais barato.
 *
 * **Posição e previsão são coisas de custo diferente** (`QueueContext`,
 * `predictQueuePrefix`). Posição é ordenação pura: não custa calendário e
 * não tem teto. Previsão é que caminha o calendário, e só se simula o
 * PREFIXO até o chamado pedido — o resto da fila não influencia a previsão
 * dele. Separar os dois foi o que permitiu ao detalhe responder a posição de
 * um chamado além da 300ª sem simular a fila inteira a cada abertura.
 *
 * **Reutiliza `./queue.ts` integralmente** — elegibilidade
 * (`isTicketInQueueAt`), ordenação (`sortQueue`), previsão
 * (`simulateQueueStarts`) e o relógio (`resolveQueueClockState`) são as
 * MESMAS funções puras da etapa 2, sem reimplementar nada aqui. Este
 * arquivo só busca dado (Prisma) e monta os parâmetros.
 *
 * **Tasks em lote.** Uma consulta para os chamados candidatos, uma segunda
 * para as Tasks vinculadas (`WHERE id IN (...)`) — nunca uma consulta de
 * Task por chamado.
 *
 * **Nunca inventa um prazo.** Chamado sem `slaStartDueAt` (legado, D16, ou
 * calendário indisponível na entrada/reclassificação) aparece com
 * `slaStartDueAt: null` e o relógio cai em `NO_SLA` — `resolveQueueClockState`
 * decide isso sozinho, por `!hasSlaData || !slaStartDueAt`.
 *
 * **Estimativa nula nunca vira duração confiável.** `estimatedMinutes` nulo
 * (chamado sem estimativa) é tratado como 0 minuto ocupado — na simulação
 * de fila (convenção já em `simulateQueueStarts`, etapa 2) e aqui, no saldo
 * de quem está em atendimento (`balanceMinutes`). Zero é "não atrasa
 * ninguém", nunca um palpite de duração real — bem diferente de inventar um
 * número plausível a partir do que já foi rastreado.
 */

import type {
  Prisma,
  Priority,
  TicketStatus,
  TicketWorkImpact,
} from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { TICKETS_TENANT_ID as TENANT_ID } from "./scope";
import { getTicketCalendar } from "./calendar-repository";
import { getTicketQueueSettings } from "./queue-settings";
import { isExecutionAllowed } from "./triage";
import {
  computeSlaRiskRatio,
  EXCLUDED_QUEUE_STATUSES,
  isTicketInQueueAt,
  queueBlockReason,
  resolveEffectiveQueueEntry,
  resolveQueueClockState,
  simulateQueueStarts,
  sortQueue,
  type QueueClockState,
  type QueueTicketSnapshot,
  type SlaClass,
} from "./queue";

/** Teto de linhas devolvidas — mesmo valor e mesmo motivo de `listTickets`
 *  (`repository.ts`): o painel não pagina hoje, e um espaço com mais que
 *  isso na fila é, por si, um sinal de que algo está preso — não desta
 *  leitura resolver.
 *
 *  **É um teto de EXIBIÇÃO, não de cálculo.** Quem precisa examinar a fila
 *  inteira — hoje só a varredura de SLA (`queue-sweep.ts`), que decidiria
 *  errado ao não ver um chamado vencido na posição 301 — passa `limit: null`.
 *  Ver o parâmetro `limit` de `listTicketQueue`. */
export const QUEUE_LIMIT = 300;

// ---------------------------------------------------------------------------
// Busca e montagem do candidato — compartilhada pelas duas entradas
// ---------------------------------------------------------------------------

/** Campos do `Ticket` que a fila precisa — nada financeiro além do que
 *  `estimatedMinutes` já é hoje em `TicketDTO` (a mesma lista já expõe). */
const CANDIDATE_SELECT = {
  id: true,
  tenantId: true,
  space: true,
  status: true,
  deletedAt: true,
  code: true,
  subject: true,
  type: true,
  taskId: true,
  priority: true,
  priorityRequested: true,
  workImpact: true,
  estimatedMinutes: true,
  protocolYear: true,
  protocolSeq: true,
  number: true,
  triageState: true,
  billingKind: true,
  deferredUntil: true,
  triagedAt: true,
  clientDecisionAt: true,
  projectLinkDecisionAt: true,
  queueEnteredAt: true,
  slaClass: true,
  slaStartDueAt: true,
  slaStartTargetMinutes: true,
} satisfies Prisma.TicketSelect;

type CandidateRow = Prisma.TicketGetPayload<{
  select: typeof CANDIDATE_SELECT;
}>;

/** `QueueTicketSnapshot` (`./queue.ts`) a partir da linha crua + a Task. */
function toSnapshot(
  row: CandidateRow,
  taskStartedAt: Date | null,
): QueueTicketSnapshot {
  return {
    id: row.id,
    tenantId: row.tenantId,
    status: row.status,
    deletedAt: row.deletedAt,
    taskStartedAt,
    persistedEnteredAt: row.queueEnteredAt,
    triageState: row.triageState,
    billingKind: row.billingKind,
    deferredUntil: row.deferredUntil,
    triagedAt: row.triagedAt,
    clientDecisionAt: row.clientDecisionAt,
    projectLinkDecisionAt: row.projectLinkDecisionAt,
  };
}

interface Candidate {
  row: CandidateRow;
  taskStartedAt: Date | null;
  trackedSeconds: number;
}

/**
 * Chamados candidatos do espaço (status não encerrado) + as Tasks
 * vinculadas, em lote. Não filtra por elegibilidade ainda — isso é
 * `isTicketInQueueAt`, aplicado por quem chama.
 */
async function loadCandidates(space: string): Promise<Candidate[]> {
  const rows = await prisma.ticket.findMany({
    where: {
      tenantId: TENANT_ID,
      space,
      deletedAt: null,
      // `EXCLUDED_QUEUE_STATUSES` é `Set<string>` de propósito em `queue.ts`
      // (módulo puro, sem acoplar ao enum do Prisma) — o cast aqui é só
      // para o WHERE, os valores são os mesmos três de sempre.
      status: { notIn: [...EXCLUDED_QUEUE_STATUSES] as TicketStatus[] },
    },
    select: CANDIDATE_SELECT,
  });

  const taskIds = rows
    .map((r) => r.taskId)
    .filter((id): id is string => id !== null);
  const tasks = taskIds.length
    ? await prisma.task.findMany({
        where: { id: { in: taskIds } },
        select: { id: true, startedAt: true, trackedSeconds: true },
      })
    : [];
  const taskById = new Map(tasks.map((t) => [t.id, t]));

  return rows.map((row) => {
    const task = row.taskId ? taskById.get(row.taskId) : undefined;
    return {
      row,
      taskStartedAt: task?.startedAt ?? null,
      trackedSeconds: task?.trackedSeconds ?? 0,
    };
  });
}

/** Saldo estimado restante de quem está em atendimento — seção 3.3:
 *  `max(0, estimatedMinutes − trackedSeconds/60)`. `estimatedMinutes` nulo
 *  vira 0 (nunca uma duração inventada a partir do tempo já rastreado). */
function balanceMinutes(candidate: Candidate): number {
  const estimated = candidate.row.estimatedMinutes ?? 0;
  return Math.max(0, estimated - candidate.trackedSeconds / 60);
}

// ---------------------------------------------------------------------------
// Contexto da fila — o que as duas entradas compartilham
// ---------------------------------------------------------------------------

/** Um membro da fila, já com o instante de entrada resolvido. */
interface QueuedEntry {
  candidate: Candidate;
  enteredAt: Date;
  hasSlaData: boolean;
}

/**
 * Tudo o que se lê do banco uma vez por chamada, mais a fila ORDENADA
 * INTEIRA (sem corte). Montar isto é barato: duas consultas de chamados/Tasks
 * e duas de calendário/metas — as mesmas que já se pagavam antes.
 *
 * **Separação que importa (etapa 11):** a POSIÇÃO de um chamado é o índice
 * em `ordered` — ordenação pura, sem calendário e sem simulação. A PREVISÃO é
 * que custa (`simulateQueueStarts` caminha o calendário dia a dia por item).
 * Quem só precisa da posição não paga a previsão, e quem precisa da previsão
 * de UM chamado paga só o prefixo até ele — ver `predictQueuePrefix`.
 */
interface QueueContext {
  now: Date;
  /** TODOS os membros da fila, ordenados. Nunca cortado aqui. */
  ordered: { id: string }[];
  byId: Map<string, QueuedEntry>;
  inProgressLanes: { balanceMinutes: number }[];
  /** Alguma frente JÁ em atendimento está sem estimativa. */
  incompleteInProgress: boolean;
  window: Awaited<ReturnType<typeof getTicketCalendar>>["window"];
  exceptions: Awaited<ReturnType<typeof getTicketCalendar>>["exceptions"];
  parallelism: number;
}

async function buildQueueContext(
  space: string,
  now: Date,
): Promise<QueueContext> {
  const candidates = await loadCandidates(space);

  const { window, exceptions } = await getTicketCalendar();
  // Só `queueParallelism` é usado na leitura — ela NUNCA recalcula prazo
  // (`slaStartDueAt` já vem congelado do banco), então as metas de dias
  // úteis (`toSlaTargets`) não entram aqui.
  const settings = await getTicketQueueSettings();

  const inProgress = candidates.filter((c) => c.taskStartedAt !== null);

  // Só quem está na fila JÁ agora — a mesma condição da trava de execução,
  // reavaliada ao vivo (etapa 2), nunca uma segunda versão dela aqui.
  const queued = candidates
    .map((c) => {
      const snapshot = toSnapshot(c.row, c.taskStartedAt);
      if (!isTicketInQueueAt(snapshot, now)) return null;
      const { enteredAt, hasSlaData } = resolveEffectiveQueueEntry(snapshot);
      // `isTicketInQueueAt` já confirmou `enteredAt` não nulo (condição 4).
      return { candidate: c, enteredAt: enteredAt as Date, hasSlaData };
    })
    .filter((x): x is QueuedEntry => x !== null);

  return {
    now,
    ordered: sortQueue(
      queued.map((q) => ({
        id: q.candidate.row.id,
        priority: q.candidate.row.priority,
        workImpact: q.candidate.row.workImpact,
        priorityRequested: q.candidate.row.priorityRequested,
        enteredAt: q.enteredAt,
        protocolYear: q.candidate.row.protocolYear,
        protocolSeq: q.candidate.row.protocolSeq,
        number: q.candidate.row.number,
      })),
    ),
    byId: new Map(queued.map((q) => [q.candidate.row.id, q])),
    inProgressLanes: inProgress.map((c) => ({
      balanceMinutes: balanceMinutes(c),
    })),
    incompleteInProgress: inProgress.some(
      (c) => c.row.estimatedMinutes == null,
    ),
    window,
    exceptions,
    parallelism: settings.queueParallelism,
  };
}

/**
 * Previsão de início para um PREFIXO da fila (as `n` primeiras posições).
 *
 * Simular o prefixo basta, e é exato: `simulateQueueStarts` é sequencial —
 * o início previsto do item `i` sai das frentes ocupadas pelos itens `0..i-1`
 * e por quem já está em atendimento, nunca de quem vem depois. Simular a fila
 * inteira para saber a previsão do 5º chamado seria trabalho jogado fora.
 *
 * Devolve também `incompleteUpTo[i]`: se a previsão da posição `i` passou por
 * alguma estimativa ausente (inclusive numa frente já em atendimento). É
 * cumulativo, porque uma lacuna lá atrás contamina tudo que vem depois.
 */
function predictQueuePrefix(
  ctx: QueueContext,
  prefix: readonly { id: string }[],
) {
  const predictions = simulateQueueStarts(
    prefix.map((t) => ({
      id: t.id,
      estimatedMinutes: ctx.byId.get(t.id)!.candidate.row.estimatedMinutes,
    })),
    ctx.inProgressLanes,
    ctx.now,
    ctx.window,
    ctx.exceptions,
    ctx.parallelism,
  );
  let incomplete = ctx.incompleteInProgress;
  const incompleteUpTo = prefix.map((t) => {
    incomplete =
      incomplete || ctx.byId.get(t.id)!.candidate.row.estimatedMinutes == null;
    return incomplete;
  });
  return { predictions, incompleteUpTo };
}

// ---------------------------------------------------------------------------
// listTicketQueue — a fila do espaço ativo (aba Fila)
// ---------------------------------------------------------------------------

export interface TicketQueueItemDTO {
  id: string;
  code: string;
  subject: string | null;
  type: string;
  priority: Priority;
  priorityRequested: Priority | null;
  workImpact: TicketWorkImpact | null;
  /** 1-indexado — seção 3.3. */
  position: number;
  /** `null` só quando `hasSlaData` é falso mas ainda assim está na fila
   *  (não deveria acontecer: quem persiste `queueEnteredAt` sempre grava a
   *  classe junto — ver `queue-entry.ts`; mantido nulável por honestidade
   *  com o tipo da coluna). */
  slaClass: SlaClass | null;
  queueEnteredAt: string; // ISO — sempre presente: só quem está na fila entra na lista
  /** `null` = sem SLA (legado, D16, ou calendário indisponível). Nunca
   *  inventado. */
  slaStartDueAt: string | null;
  clockState: QueueClockState;
  /** Previsão NÃO vinculante (seção 3.3) — "pode mudar com novas
   *  prioridades. Não é um prazo garantido." */
  predictedStartAt: string; // ISO
  /** A simulação passou por ao menos uma estimativa ausente (inclusive
   *  atendimento já em andamento). A UI só exibe este sinal decidido no
   *  servidor; não tenta reconstruir as frentes da fila. */
  predictionIncomplete: boolean;
  /** Só para a UI decidir se mostra a estimativa — nunca usada como
   *  duração confiável quando nula (ver cabeçalho do módulo). */
  estimatedMinutes: number | null;
}

export interface TicketQueueDTO {
  items: TicketQueueItemDTO[];
}

/**
 * A fila de um espaço — por padrão o ATIVO (mesma resolução de
 * `listTickets`, `getActiveSpaceId()`). `spaceOverride` existe para quem já
 * SABE o espaço por outra via que não o cookie da sessão — hoje só
 * `getTicketQueueBlock` (etapa 7: montar o e-mail de `QUEUE_ENTERED` fora de
 * uma requisição com cookie de espaço, ou numa onde o cookie poderia
 * apontar para outro — mesmo cuidado de "nunca deixar o espaço cair no
 * padrão por omissão" já aplicado em `listEligibleProjectsForCorrection`).
 *
 * `now` só existe para teste determinístico — todo chamador de produção usa
 * o padrão.
 *
 * `limit` é o teto de itens DEVOLVIDOS (padrão `QUEUE_LIMIT`). `null` desliga
 * o corte, e existe por um motivo só: a varredura de SLA (`queue-sweep.ts`)
 * precisa VER a fila inteira para decidir quem está `AT_RISK`/`BREACHED`. Com
 * o corte, um chamado na posição 301 nunca recebia alerta no sino — e, pela
 * ordenação (seção 3.2), quem cai depois da 300ª é justamente o de menor
 * prioridade, que costuma ser o mais antigo e o mais provável de estar
 * vencido. O corte é de PAGINAÇÃO da tela, nunca de quem o sistema enxerga.
 *
 * Desligar o corte **não muda** o resultado dos itens que já apareciam:
 * `sortQueue` roda sobre todos os membros antes do `slice` (o corte nunca
 * reordenou nada) e `simulateQueueStarts` é sequencial — a previsão do item
 * `i` depende só dos itens antes dele. Os 300 primeiros saem idênticos com e
 * sem `limit`; só passam a existir os de 301 em diante. Há teste.
 *
 * Custo: nenhuma consulta a mais. `loadCandidates` já lê todos os chamados
 * não encerrados do espaço — o corte só encurtava o array em memória e a
 * simulação, que é O(n·P).
 */
export async function listTicketQueue(
  now: Date = new Date(),
  spaceOverride?: string,
  limit: number | null = QUEUE_LIMIT,
): Promise<TicketQueueDTO> {
  const space = spaceOverride ?? (await getActiveSpaceId());
  const ctx = await buildQueueContext(space, now);
  const { window, exceptions, byId } = ctx;

  const capped = limit === null ? ctx.ordered : ctx.ordered.slice(0, limit);
  const { predictions, incompleteUpTo } = predictQueuePrefix(ctx, capped);

  const items: TicketQueueItemDTO[] = capped.map((ordered_item, index) => {
    const q = byId.get(ordered_item.id)!;
    const row = q.candidate.row;
    const predicted = predictions[index];
    const predictedStartAfterDeadline =
      q.hasSlaData && row.slaStartDueAt
        ? predicted.predictedStartAt.getTime() > row.slaStartDueAt.getTime()
        : false;
    const riskRatio =
      q.hasSlaData && row.slaStartDueAt
        ? computeSlaRiskRatio(
            q.enteredAt,
            row.slaStartDueAt,
            now,
            window,
            exceptions,
          )
        : null;
    const clockState = resolveQueueClockState({
      now,
      // Quem chegou até aqui já passou por `isTicketInQueueAt`, que inclui
      // a MESMA checagem — nunca reavaliada duas vezes com resultado
      // divergente.
      isExecutionAllowedNow: true,
      enteredAt: q.enteredAt,
      hasSlaData: q.hasSlaData,
      taskStartedAt: null, // condição 5 de isTicketInQueueAt já garante isto
      slaStartDueAt: row.slaStartDueAt,
      riskRatio,
      predictedStartAfterDeadline,
    });

    return {
      id: row.id,
      code: row.code,
      subject: row.subject,
      type: row.type,
      priority: row.priority,
      priorityRequested: row.priorityRequested,
      workImpact: row.workImpact,
      position: index + 1,
      slaClass: row.slaClass,
      queueEnteredAt: q.enteredAt.toISOString(),
      slaStartDueAt: row.slaStartDueAt ? row.slaStartDueAt.toISOString() : null,
      clockState,
      predictedStartAt: predicted.predictedStartAt.toISOString(),
      predictionIncomplete: incompleteUpTo[index],
      estimatedMinutes: row.estimatedMinutes,
    };
  });

  return { items };
}

// ---------------------------------------------------------------------------
// getTicketQueueBlock — bloco "Fila e SLA" no detalhe (getTicket)
// ---------------------------------------------------------------------------

export interface TicketQueueBlockDTO {
  /** Está na fila NESTE instante (`isTicketInQueueAt`)? */
  inQueue: boolean;
  /** Só quando `inQueue` — posição não existe fora da fila viva. */
  position: number | null;
  slaClass: SlaClass | null;
  /** Instante de entrada — pode estar no FUTURO (adiado, `SCHEDULED`) e
   *  pode ser nulo (nunca ficou elegível com o estado atual). */
  queueEnteredAt: string | null;
  slaStartDueAt: string | null;
  clockState: QueueClockState;
  /** Só quando `inQueue` — fora da fila viva não há simulação. */
  predictedStartAt: string | null;
  /** Só é verdadeiro quando a previsão usa alguma estimativa ausente. */
  predictionIncomplete: boolean;
  /** Motivo humano do bloqueio — só quando `clockState === "BLOCKED"`. */
  blockReason: string | null;
}

/** O que `getTicket` já tem em mãos (a própria linha do `Ticket`, mais o
 *  `startedAt`/`trackedSeconds` da Task, se houver). Formato solto de
 *  propósito — não força `getTicket` a fazer uma segunda leitura só para
 *  bater com `CandidateRow`. */
export interface TicketForQueueBlock {
  id: string;
  tenantId: string;
  space: string;
  status: string;
  deletedAt: Date | null;
  priority: Priority;
  triageState: QueueTicketSnapshot["triageState"];
  billingKind: QueueTicketSnapshot["billingKind"];
  deferredUntil: Date | null;
  triagedAt: Date | null;
  clientDecisionAt: Date | null;
  projectLinkDecisionAt: Date | null;
  queueEnteredAt: Date | null;
  slaClass: SlaClass | null;
  slaStartDueAt: Date | null;
}

/**
 * Bloco "Fila e SLA" de UM chamado — para `getTicket`. Cobre os 8 estados
 * do relógio, inclusive os que `listTicketQueue` nunca produz.
 *
 * Só monta o contexto da fila quando o chamado REALMENTE está nela agora —
 * é o único caso em que posição e previsão existem. Fora disso, computa
 * sozinho, sem tocar o calendário duas vezes.
 *
 * Posição e previsão são calculadas separadamente (ver `QueueContext`): a
 * posição é um índice na ordenação, a previsão simula só o prefixo até este
 * chamado. Não há corte de exibição neste caminho — o chamado na posição 301
 * tem posição como qualquer outro.
 */
export async function getTicketQueueBlock(
  ticket: TicketForQueueBlock,
  taskStartedAt: Date | null,
  now: Date = new Date(),
): Promise<TicketQueueBlockDTO> {
  const snapshot: QueueTicketSnapshot = {
    id: ticket.id,
    tenantId: ticket.tenantId,
    status: ticket.status,
    deletedAt: ticket.deletedAt,
    taskStartedAt,
    persistedEnteredAt: ticket.queueEnteredAt,
    triageState: ticket.triageState,
    billingKind: ticket.billingKind,
    deferredUntil: ticket.deferredUntil,
    triagedAt: ticket.triagedAt,
    clientDecisionAt: ticket.clientDecisionAt,
    projectLinkDecisionAt: ticket.projectLinkDecisionAt,
  };

  const isAllowedNow = isExecutionAllowed(
    {
      triageState: ticket.triageState,
      billingKind: ticket.billingKind,
      deferredUntil: ticket.deferredUntil,
    },
    now,
  );
  const { enteredAt, hasSlaData } = resolveEffectiveQueueEntry(snapshot);
  const inQueueNow = isTicketInQueueAt(snapshot, now);

  let position: number | null = null;
  let predictedStartAt: Date | null = null;
  let predictedStartAfterDeadline = false;
  let predictionIncomplete = false;

  let calendar: Awaited<ReturnType<typeof getTicketCalendar>> | null = null;

  if (inQueueNow) {
    // Espaço SEMPRE explícito (`ticket.space`, já em mãos) — nunca o cookie
    // da sessão. `getTicketQueueBlock` é chamado tanto de `getTicket`
    // (onde o cookie já bate, por construção) quanto do e-mail de
    // `QUEUE_ENTERED` (etapa 7, sem cookie de espaço nenhum) — um só
    // caminho, sem depender de qual dos dois é o chamador.
    //
    // **Nunca passa por `listTicketQueue`** (etapa 11). Antes passava, e com
    // isso herdava o teto de exibição: um chamado na posição 301+ não era
    // encontrado pelo `.find()` e o bloco devolvia `inQueue: true` com
    // `position: null` — a tela dizia "está na fila" sem saber onde.
    //
    // Aqui a POSIÇÃO vem da ordenação pura (índice em `ctx.ordered`, que não
    // tem corte e não custa calendário), e a PREVISÃO vem de simular apenas
    // o PREFIXO até este chamado. Para quem está na 5ª posição isso é uma
    // simulação de 5 itens em vez de 300 — mais barato que o comportamento
    // anterior, não mais caro; para quem está na 301ª, é a resposta certa
    // onde antes não havia resposta.
    const ctx = await buildQueueContext(ticket.space, now);
    calendar = { window: ctx.window, exceptions: ctx.exceptions };
    const index = ctx.ordered.findIndex((t) => t.id === ticket.id);
    if (index >= 0) {
      position = index + 1;
      const { predictions, incompleteUpTo } = predictQueuePrefix(
        ctx,
        ctx.ordered.slice(0, index + 1),
      );
      predictedStartAt = predictions[index].predictedStartAt;
      predictionIncomplete = incompleteUpTo[index];
      predictedStartAfterDeadline = ticket.slaStartDueAt
        ? predictedStartAt.getTime() > ticket.slaStartDueAt.getTime()
        : false;
    }
  }

  let riskRatio: number | null = null;
  if (hasSlaData && ticket.slaStartDueAt && !taskStartedAt) {
    // Reusa o calendário já lido acima quando o chamado está na fila — fora
    // dela não houve leitura nenhuma, e aí sim vale a consulta.
    const { window, exceptions } = calendar ?? (await getTicketCalendar());
    riskRatio = computeSlaRiskRatio(
      enteredAt as Date,
      ticket.slaStartDueAt,
      now,
      window,
      exceptions,
    );
  }

  const clockState = resolveQueueClockState({
    now,
    isExecutionAllowedNow: isAllowedNow,
    enteredAt,
    hasSlaData,
    taskStartedAt,
    slaStartDueAt: ticket.slaStartDueAt,
    riskRatio,
    predictedStartAfterDeadline,
  });

  return {
    inQueue: inQueueNow,
    position,
    slaClass: ticket.slaClass,
    queueEnteredAt: enteredAt ? enteredAt.toISOString() : null,
    slaStartDueAt: ticket.slaStartDueAt
      ? ticket.slaStartDueAt.toISOString()
      : null,
    clockState,
    predictedStartAt: predictedStartAt ? predictedStartAt.toISOString() : null,
    predictionIncomplete,
    blockReason:
      clockState === "BLOCKED"
        ? queueBlockReason(
            {
              triageState: ticket.triageState,
              billingKind: ticket.billingKind,
              deferredUntil: ticket.deferredUntil,
              triagedAt: ticket.triagedAt,
              clientDecisionAt: ticket.clientDecisionAt,
              projectLinkDecisionAt: ticket.projectLinkDecisionAt,
            },
            now,
          )
        : null,
  };
}
