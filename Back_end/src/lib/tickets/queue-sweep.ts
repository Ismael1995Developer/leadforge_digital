/**
 * Varredura da Fila e SLA — 2C, etapa 8 (`docs/tickets-2c-fila-sla.md`,
 * seções 3.7, 4.2, 5). Roda num cron (`/api/cron/tickets-fila-sla`), nunca
 * dentro de uma rota síncrona — mesmo desenho de `escalation.ts` (2B).
 *
 * Quatro responsabilidades independentes, descritas abaixo na ordem
 * CONCEITUAL (a de EXECUÇÃO é outra — ver "Ordem das fases"):
 *
 * 1. **`QUEUE_ENTERED` dos adiados que chegaram à data.** A entrada de um
 *    chamado `DEFERRED` é gravada na decisão (`queue-entry.ts`, etapa 4) com
 *    `queueEnteredAt` no FUTURO — nenhuma rota síncrona envia o aviso nesse
 *    caso (`isImmediateQueueEntry` é falso). Esta varredura é quem detecta
 *    que a data chegou e dispara `deliverQueueEnteredEmail` pela primeira
 *    vez. Reusa o MESMO motor da etapa 7 — nenhuma lógica de envio nova.
 * 2. **`EXECUTION_STARTED` por `Task.startedAt`.** Nenhuma rota cria a Task
 *    (ela nasce na abertura do chamado — ver `on-opened.ts`); só o Kanban ou
 *    o cronômetro gravam `startedAt`, e nenhum dos dois conhece Tickets.
 *    Esta varredura é o ÚNICO lugar que detecta o início e dispara o aviso
 *    (`deliverExecutionStartedEmail`, extraído desta etapa reusando o mesmo
 *    motor genérico de `ticket-email-delivery.ts`).
 * 3. **Reenvio de `QUEUE_ENTERED`/`EXECUTION_STARTED` com falha, até 3
 *    tentativas.** Nenhum botão "reenviar" existe para estes dois avisos
 *    nesta fase (diferente de `OPENING`, que tem `RESEND_LIMITS` em
 *    `opening-email.ts`) — o único reenvio é este cron, com teto PRÓPRIO
 *    (`MAX_EMAIL_ATTEMPTS`), reaproveitando o contador `attempts` que já
 *    existe em `TicketEmailDelivery` (a mesma coluna que os dois motores já
 *    incrementam a cada tentativa, enviada ou falha).
 * 4. **Alertas de SLA no sino** (`ticket.sla_at_risk`/`ticket.sla_breached`,
 *    seção 3.7). Reusa `listTicketQueue` (etapa 6) — o MESMO relógio que a
 *    aba Fila mostra, por espaço — para nunca o sino e a UI divergirem sobre
 *    o que está em risco, mas **sem o teto de 300 da tela** (`limit: null`):
 *    aquele corte é paginação, e herdá-lo deixava sem alerta justamente o
 *    chamado da posição 301 — o de menor prioridade pela ordenação da seção
 *    3.2, que é o mais propenso a vencer esquecido. `dedupKey` inclui
 *    `slaStartDueAt` (`notifications.ts`): reclassificar o prazo gera uma
 *    ocorrência NOVA automaticamente, sem código extra aqui.
 * 5. **Encerramento automático (2D).** Pedido de confirmação entregue e sem
 *    manifestação no prazo fecha como `NO_REQUESTER_RESPONSE`
 *    (`closure-repository.ts`: lock do chamado + CAS por ciclo). Roda logo
 *    depois dos alertas de SLA; o aviso ao solicitante vai pela fila de
 *    horário comercial.
 *
 * **D16 — chamado legado nunca gera aviso.** Chamado sem `queueEnteredAt`
 * (liberado antes da 2C) nunca entra nos candidatos de `QUEUE_ENTERED` (a
 * condição é `queueEnteredAt <= now`, que o Postgres já exclui para NULL) nem
 * de `EXECUTION_STARTED` (filtro explícito `queueEnteredAt: { not: null }`) —
 * e nunca produz `AT_RISK`/`BREACHED` (o relógio cai em `NO_SLA` sem
 * `slaStartDueAt`, `queue.ts`). **D17 — destinatário legado:** quem recebe os
 * alertas no sino continua sendo resolvido por `resolveTicketTeam`
 * (`notifications.ts`), que desde a etapa 9 reutiliza
 * `assertTicketsAccess`, exige conta ativa e permissão pertinente e falha
 * fechado para vínculo revogado. Nenhum vínculo ou backfill é criado aqui.
 *
 * **Concorrência.** Nenhum lock novo. As três responsabilidades já se
 * apoiam em mecanismos idempotentes existentes:
 *
 *   - `QUEUE_ENTERED`/`EXECUTION_STARTED`: reserva por CAS de
 *     `claimTicketEmailAttempt` (`ticket-email-delivery.ts`) — no máximo um
 *     `SENT` por chamado, mesmo com o cron rodando em paralelo com uma rota
 *     ou consigo mesmo (retry do n8n, duas instâncias);
 *   - alertas de SLA: `@@unique([tenantId, dedupKey])` em `Notification`
 *     (`createNotificationsIdempotent`, `skipDuplicates: true`) — a mesma
 *     ocorrência nunca duplica, mesmo sob duas varreduras simultâneas.
 *
 * **Tenant.** Toda consulta filtra `tenantId = TICKETS_TENANT_ID`
 * explicitamente (D18) — nunca um `WHERE` sem tenant que dependa de só
 * existir um tenant hoje.
 *
 * **Ordem das fases (etapa 11).** A execução é: **alertas de SLA primeiro**,
 * depois `QUEUE_ENTERED`, depois `EXECUTION_STARTED`. A ordem é a correção de
 * um defeito real: as fases de e-mail abrem conexão SMTP, e o transporte
 * tolera até ~23 s por mensagem (`connectionTimeout`/`greetingTimeout` de 8 s
 * + `socketTimeout` de 15 s, `Back_end/src/lib/email/sender.ts`). Com um SMTP lento ou
 * caindo, DUAS mensagens presas bastavam para consumir os 45 s do ciclo — e
 * os alertas de SLA, que são o mecanismo de proteção contra chamado
 * esquecido, não saíam NENHUMA vez, ciclo após ciclo, justamente quando o
 * sistema já estava degradado.
 *
 * Inverter resolve porque a fase de SLA não fala com o mundo externo: lê a
 * fila e grava notificação, tudo banco, com o orçamento checado a cada
 * chamado. Ela não trava e não demora de forma imprevisível. Para o problema
 * simétrico (uma fila gigante atrasando os e-mails), ela cede a vez em
 * `SLA_PHASE_BUDGET_SHARE` do orçamento.
 *
 * Nada se perde quando uma fase não termina: e-mail não enviado continua
 * candidato no ciclo seguinte (com `attempts` intacto e o teto de
 * `MAX_EMAIL_ATTEMPTS` preservado), e alerta não emitido é recalculado do
 * banco. As duas garantias de não-duplicação — a reserva por CAS e o
 * `dedupKey` — independem da ordem.
 *
 * **Orçamento e `partial`.** Mesmo desenho de `escalation.ts`: um teto de
 * tempo por ciclo (`DEFAULT_BUDGET_MS`), checado entre candidatos — não no
 * meio de um envio — para nunca cortar um SMTP ou uma transação pela
 * metade. O que sobrar fica para o próximo ciclo (nada fica perdido: os
 * candidatos são sempre recalculados do banco, nunca de uma fila em
 * memória). Na fase 3 o orçamento é checado por CHAMADO, não só por espaço:
 * sem o teto de 300, o tempo é a única trava do ciclo.
 */

import type { TicketStatus } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { TICKETS_TENANT_ID } from "./scope";
import { EXCLUDED_QUEUE_STATUSES } from "./queue";
import { listTicketQueue } from "./queue-repository";
import {
  deliverExecutionStartedEmail,
  deliverQueueEnteredEmail,
} from "./queue-email";
import { notifyTicketTeamSafe } from "./notifications";
import {
  autoCloseCycle,
  listAutoCloseCandidates,
  listClosureReminderCandidates,
} from "./closure-repository";
import {
  sendClosureCompletedEmail,
  sendClosureReminderEmail,
} from "./closure-notify";

/** Teto por ciclo — mesmo valor e motivo de `escalation.ts`. */
export const DEFAULT_BATCH_LIMIT = 100;

/** Mesmo orçamento e mesma razão de `escalation.ts` (rota com
 *  `maxDuration = 60`, o n8n corta em 55s). */
export const DEFAULT_BUDGET_MS = 45_000;

/**
 * Total de tentativas permitidas por (chamado, tipo de aviso) — não
 * "reenvios além da primeira". A 1ª tentativa (imediata, numa rota, ou o
 * próprio cron quando a entrada é adiada) já conta 1; este cron para de
 * tentar quando `attempts` chega a 3.
 */
export const MAX_EMAIL_ATTEMPTS = 3;

/**
 * Fatia do orçamento que a fase de alertas de SLA pode consumir antes de
 * ceder a vez às fases de e-mail (ver "Ordem das fases" no cabeçalho).
 *
 * Metade é folga larga: a fase de SLA não abre conexão SMTP — é leitura de
 * fila e escrita de notificação, tudo banco — e checa o orçamento a cada
 * chamado, então respeita o limite com precisão, sem operação longa e
 * ininterrompível no meio. A fatia existe para o caso inverso do que ela
 * resolve: uma fila enorme não pode fazer os e-mails nunca saírem.
 */
export const SLA_PHASE_BUDGET_SHARE = 0.5;

export interface QueueSweepOptions {
  /** O "agora" da varredura. Nos testes, é como o tempo passa. */
  now?: Date;
  /** Simulação: conta o que SERIA feito e não grava nem envia nada. */
  dryRun?: boolean;
  batchLimit?: number;
  budgetMs?: number;
}

export interface QueueSweepResult {
  dryRun: boolean;
  /** O orçamento acabou antes de examinar tudo; o resto fica para o próximo ciclo. */
  partial: boolean;

  queueEnteredChecked: number;
  queueEnteredSent: number;
  queueEnteredFailed: number;

  executionStartedChecked: number;
  executionStartedSent: number;
  executionStartedFailed: number;

  /** Tickets para os quais uma notificação NOVA de risco/vencimento foi
   *  gravada nesta execução — repetir a varredura com o mesmo prazo não soma
   *  aqui (idempotente por `dedupKey`). */
  slaAtRiskNotified: number;
  slaBreachedNotified: number;

  /** Encerramento automático (2D): pedidos de confirmação vencidos. */
  autoCloseChecked: number;
  autoClosed: number;
  /** Lembretes antes do encerramento automático (opcional por Space). */
  remindersSent: number;
  wouldRemind?: number;

  /** Só no modo simulação. */
  wouldAutoClose?: number;
  wouldSendQueueEntered?: number;
  wouldSendExecutionStarted?: number;
  wouldNotifyAtRisk?: number;
  wouldNotifyBreached?: number;
}

/**
 * Candidatos a `QUEUE_ENTERED`: entrada já registrada e já chegou (inclui o
 * adiado cuja data chegou agora) e nunca foi enviado com sucesso — nunca
 * tentado (adiado, primeira vez) OU `FAILED` com menos de
 * `MAX_EMAIL_ATTEMPTS` tentativas. `queueEnteredAt: { lte: now }` já exclui
 * `NULL` no Postgres (comparação com nulo nunca é verdadeira) — legado nunca
 * entra aqui, sem precisar de uma condição extra.
 *
 * `deliverQueueEnteredEmail` decide sozinho o resultado (`SENT`/`SKIPPED`
 * se o chamado saiu da fila entre a entrada e o envio/etc.) — esta função só
 * decide QUEM tentar, nunca reimplementa esse julgamento.
 */
async function loadQueueEnteredCandidates(
  now: Date,
  take: number,
): Promise<string[]> {
  const rows = await prisma.ticket.findMany({
    where: {
      tenantId: TICKETS_TENANT_ID,
      deletedAt: null,
      queueEnteredAt: { lte: now },
      OR: [
        { emailDeliveries: { none: { kind: "QUEUE_ENTERED" } } },
        {
          emailDeliveries: {
            some: {
              kind: "QUEUE_ENTERED",
              status: "FAILED",
              attempts: { lt: MAX_EMAIL_ATTEMPTS },
            },
          },
        },
      ],
    },
    select: { id: true },
    orderBy: { queueEnteredAt: "asc" },
    take,
  });
  return rows.map((r) => r.id);
}

/**
 * Candidatos a `EXECUTION_STARTED`: chamado com Task vinculada, `Task
 * .startedAt` preenchido, ENTRADA na fila registrada (D16 — legado nunca
 * ganha aviso) e nunca enviado com sucesso (mesma regra de tentativas do
 * `QUEUE_ENTERED`, acima).
 *
 * Duas consultas, nunca uma por chamado: sem relação Prisma entre `Ticket`
 * e `Task` (soft-FK, mesmo padrão de `contractId`/`dealId` — ver
 * `schema.prisma`), a checagem de `startedAt` não cabe no `WHERE` do
 * `Ticket`. O `take` é aplicado DEPOIS do filtro por `startedAt`, nunca
 * antes — do contrário, os N chamados mais antigos SEM Task iniciada
 * esconderiam os que já começaram e vêm depois (mesmo cuidado de
 * `escalation.ts` com `escalationDueAt`).
 */
async function loadExecutionStartedCandidates(take: number): Promise<string[]> {
  const rows = await prisma.ticket.findMany({
    where: {
      tenantId: TICKETS_TENANT_ID,
      deletedAt: null,
      queueEnteredAt: { not: null },
      taskId: { not: null },
      OR: [
        { emailDeliveries: { none: { kind: "EXECUTION_STARTED" } } },
        {
          emailDeliveries: {
            some: {
              kind: "EXECUTION_STARTED",
              status: "FAILED",
              attempts: { lt: MAX_EMAIL_ATTEMPTS },
            },
          },
        },
      ],
    },
    select: { id: true, taskId: true },
    orderBy: { queueEnteredAt: "asc" },
  });
  if (rows.length === 0) return [];

  const taskIds = rows.map((r) => r.taskId as string);
  const tasksIniciadas = await prisma.task.findMany({
    where: { id: { in: taskIds }, startedAt: { not: null } },
    select: { id: true },
  });
  const iniciadas = new Set(tasksIniciadas.map((t) => t.id));

  return rows
    .filter((r) => iniciadas.has(r.taskId as string))
    .slice(0, take)
    .map((r) => r.id);
}

/** Espaços com chamado ativo no tenant — a fila é lida POR espaço
 *  (`listTicketQueue`), então a varredura de SLA precisa saber quais
 *  espaços examinar, sem depender de uma lista fixa de espaços habilitados
 *  (um espaço desabilitado hoje pode ter chamados antigos ainda ativos). */
async function loadActiveSpaces(): Promise<string[]> {
  const rows = await prisma.ticket.findMany({
    where: {
      tenantId: TICKETS_TENANT_ID,
      deletedAt: null,
      status: { notIn: [...EXCLUDED_QUEUE_STATUSES] as TicketStatus[] },
    },
    select: { space: true },
    distinct: ["space"],
  });
  return rows.map((r) => r.space);
}

export async function runTicketQueueSweep(
  options: QueueSweepOptions = {},
): Promise<QueueSweepResult> {
  const now = options.now ?? new Date();
  const dryRun = options.dryRun ?? false;
  const batchLimit = options.batchLimit ?? DEFAULT_BATCH_LIMIT;
  const budgetMs = options.budgetMs ?? DEFAULT_BUDGET_MS;
  const inicio = Date.now();
  /** Estourou o orçamento? `limite` menor que o total é como uma fase cede
   *  a vez à seguinte antes de consumir o ciclo inteiro. */
  const semOrcamento = (limite: number = budgetMs) =>
    Date.now() - inicio >= limite;

  const result: QueueSweepResult = {
    dryRun,
    partial: false,
    queueEnteredChecked: 0,
    queueEnteredSent: 0,
    queueEnteredFailed: 0,
    executionStartedChecked: 0,
    executionStartedSent: 0,
    executionStartedFailed: 0,
    slaAtRiskNotified: 0,
    slaBreachedNotified: 0,
    autoCloseChecked: 0,
    autoClosed: 0,
    remindersSent: 0,
  };

  // ---- 1. Alertas de SLA no sino — AT_RISK / BREACHED, por espaço ----
  // Vem ANTES do SMTP de propósito — ver "Ordem das fases" no cabeçalho.
  const limiteSla = budgetMs * SLA_PHASE_BUDGET_SHARE;
  if (semOrcamento(limiteSla)) {
    result.partial = true;
  } else {
    const spaces = await loadActiveSpaces();
    let wouldAtRisk = 0;
    let wouldBreached = 0;
    let orcamentoAcabou = false;
    for (const space of spaces) {
      if (semOrcamento(limiteSla)) {
        orcamentoAcabou = true;
        break;
      }
      // MESMO relógio da aba Fila (etapa 6) — nunca uma segunda versão do
      // cálculo aqui, para o sino e a UI nunca divergirem sobre o que está
      // em risco.
      //
      // `limit: null` — a fila INTEIRA, sem o teto de 300 da tela. O teto é
      // de paginação: quem cai depois da 300ª posição é, pela ordenação da
      // seção 3.2, o de MENOR prioridade — e portanto o mais propenso a
      // envelhecer até vencer sem ninguém olhar. Herdar o corte aqui deixava
      // exatamente esses chamados sem alerta no sino, em silêncio. Os 300
      // primeiros saem idênticos com e sem corte (`sortQueue` roda antes do
      // `slice`; a previsão é sequencial) — o que muda é só passarem a
      // existir os de 301 em diante.
      const queue = await listTicketQueue(now, space, null);
      for (const item of queue.items) {
        // Orçamento checado POR CHAMADO, não só por espaço: sem o corte de
        // 300 a lista não tem mais teto próprio, e o tempo passa a ser a
        // única trava do ciclo (a rota tem `maxDuration = 60`). Parar não
        // perde nada — o próximo ciclo recalcula os candidatos do banco, e o
        // `dedupKey` impede aviso repetido de quem já foi avisado.
        if (semOrcamento(limiteSla)) {
          orcamentoAcabou = true;
          break;
        }
        if (item.clockState !== "AT_RISK" && item.clockState !== "BREACHED") {
          continue;
        }
        // Defesa: `AT_RISK`/`BREACHED` só existem com `slaStartDueAt`
        // presente (`resolveQueueClockState`), mas o tipo é nulável — nunca
        // monta o dedupKey com uma data inventada.
        if (!item.slaStartDueAt) continue;

        if (dryRun) {
          if (item.clockState === "AT_RISK") wouldAtRisk++;
          else wouldBreached++;
          continue;
        }

        const slaStartDueAt = new Date(item.slaStartDueAt);
        const notified = await notifyTicketTeamSafe(
          item.id,
          item.clockState === "AT_RISK"
            ? { kind: "sla_at_risk", slaStartDueAt }
            : { kind: "sla_breached", slaStartDueAt },
        );
        if (notified && notified.created > 0) {
          if (item.clockState === "AT_RISK") result.slaAtRiskNotified++;
          else result.slaBreachedNotified++;
        }
      }
      if (orcamentoAcabou) break;
    }
    if (orcamentoAcabou) result.partial = true;
    if (dryRun) {
      result.wouldNotifyAtRisk = wouldAtRisk;
      result.wouldNotifyBreached = wouldBreached;
    }
  }

  // ---- 1b. Encerramento automático: confirmação sem manifestação no prazo ----
  // A transição é banco (lock + CAS por ciclo — duas varreduras simultâneas
  // fecham UMA vez); o aviso ao solicitante passa pela fila de horário
  // comercial e nunca desfaz o encerramento.
  if (semOrcamento()) {
    result.partial = true;
  } else {
    const candidatos = await listAutoCloseCandidates(now, batchLimit);
    if (dryRun) {
      result.wouldAutoClose = candidatos.length;
    } else {
      for (const cycleId of candidatos) {
        if (semOrcamento()) {
          result.partial = true;
          break;
        }
        result.autoCloseChecked++;
        const closed = await autoCloseCycle(cycleId, now);
        if (!closed.closed) continue;
        result.autoClosed++;
        await sendClosureCompletedEmail(cycleId, { now });
      }
    }
  }

  // ---- 1c. Lembrete antes do encerramento automático (opcional por Space) ----
  // Reserva atômica por ciclo (`reminderSentAt`): no máximo um por pedido.
  if (!semOrcamento()) {
    const lembretes = await listClosureReminderCandidates(now, batchLimit);
    if (dryRun) {
      result.wouldRemind = lembretes.length;
    } else {
      for (const cycleId of lembretes) {
        if (semOrcamento()) {
          result.partial = true;
          break;
        }
        const sent = await sendClosureReminderEmail(cycleId, { now });
        if (sent === "SENT") result.remindersSent++;
      }
    }
  }

  // ---- 2. QUEUE_ENTERED: adiados que chegaram à data + reenvio de FAILED ----
  if (semOrcamento()) {
    result.partial = true;
  } else {
    const candidatos = await loadQueueEnteredCandidates(now, batchLimit);
    if (dryRun) {
      result.wouldSendQueueEntered = candidatos.length;
    } else {
      for (const ticketId of candidatos) {
        if (semOrcamento()) {
          result.partial = true;
          break;
        }
        result.queueEnteredChecked++;
        const outcome = await deliverQueueEnteredEmail(ticketId, now);
        if (outcome.outcome === "SENT") result.queueEnteredSent++;
        else if (outcome.outcome === "FAILED") result.queueEnteredFailed++;
      }
    }
  }

  // ---- 3. EXECUTION_STARTED: Task.startedAt detectado + reenvio de FAILED ----
  if (semOrcamento()) {
    result.partial = true;
  } else {
    const candidatos = await loadExecutionStartedCandidates(batchLimit);
    if (dryRun) {
      result.wouldSendExecutionStarted = candidatos.length;
    } else {
      for (const ticketId of candidatos) {
        if (semOrcamento()) {
          result.partial = true;
          break;
        }
        result.executionStartedChecked++;
        const outcome = await deliverExecutionStartedEmail(ticketId, now);
        if (outcome.outcome === "SENT") result.executionStartedSent++;
        else if (outcome.outcome === "FAILED") result.executionStartedFailed++;
      }
    }
  }

  return result;
}
