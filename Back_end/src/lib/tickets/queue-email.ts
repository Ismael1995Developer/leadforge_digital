/**
 * Aviso `QUEUE_ENTERED` ao solicitante — 2C, etapa 7
 * (`docs/tickets-2c-fila-sla.md`, seção 3.7, D14 opção A).
 *
 * Mesmo desenho de `opening-email.ts` (reserva por CAS, SMTP fora de
 * transação, só a categoria da falha gravada), reusando o motor GENÉRICO de
 * `ticket-email-delivery.ts` em vez de repetir a mecânica. Diferença
 * deliberada: **sem `RESEND_LIMITS`** — não há botão "reenviar" para este
 * aviso nesta fase; o único reenvio é o do cron (etapa 8), com sua própria
 * regra (até 3 tentativas). Por isso a reserva aqui não precisa de lock de
 * tenant nem de limite algum: um disparo automático, uma vez, por caminho.
 *
 * **Posição e previsão vêm de `queue-repository.ts` (etapa 6), nunca
 * recalculadas aqui** — `getTicketQueueBlock` é chamado com o ESPAÇO do
 * próprio chamado, nunca o cookie de sessão (ver a nota em
 * `queue-repository.ts`): quem dispara este e-mail é uma rota autenticada,
 * mas o e-mail tem que valer para o ESPAÇO do chamado, não para onde o
 * cookie de quem agiu porventura aponta.
 *
 * **Nunca envia para um chamado que não está de fato na fila agora.** Entre
 * o commit que liberou o chamado e o disparo deste e-mail não há
 * transação nenhuma seguindo aberta — em teoria (nunca visto na prática,
 * mas o código não assume) o chamado poderia ter saído da fila de novo
 * (ex.: reprocessamento) antes do envio. Nesse caso, `SKIPPED`, nunca um
 * e-mail com posição/previsão inventadas.
 */

import { prisma } from "@backend/lib/prisma";
import { sendAutomaticEmail } from "@backend/lib/email/automatic-delivery";
import { describeEmailFailure } from "@backend/lib/email/test-message";
import { logWarn } from "@backend/lib/observability/logger";
import { getTicketForm } from "./form-config";
import {
  executionStartedSubject,
  queueEnteredSubject,
  renderExecutionStartedEmail,
  renderQueueEnteredEmail,
} from "./email";
import { brandedConfig } from "./opening-email";
import { getTicketQueueBlock } from "./queue-repository";
import {
  claimTicketEmailAttempt,
  ensureTicketEmailDelivery,
  finalizeTicketEmailDelivery,
} from "./ticket-email-delivery";

/** Desfecho de qualquer aviso de Fila/SLA — mesmo formato para
 *  `deliverQueueEnteredEmail` e `deliverExecutionStartedEmail`, os dois
 *  motores desta etapa reusando `ticket-email-delivery.ts`. */
export type TicketQueueEmailOutcome =
  | { outcome: "SENT" }
  | { outcome: "ALREADY_SENT" }
  | { outcome: "IN_PROGRESS" }
  | { outcome: "FAILED"; message: string }
  | { outcome: "SKIPPED"; message: string }
  | { outcome: "NOT_FOUND" };

const SEM_FORMULARIO_MESSAGE =
  "Formulário do espaço não configurado — sem template para montar o e-mail.";
const FORA_DA_FILA_MESSAGE =
  "O chamado não está mais na fila no momento do envio.";
const LEGADO_MESSAGE =
  "Chamado sem entrada registrada na fila (anterior à 2C, D16) — sem aviso.";

/**
 * Envia o aviso de entrada na fila. Idempotente e seguro sob concorrência
 * (reserva por CAS, `ticket-email-delivery.ts`): no máximo um `SENT` por
 * chamado, mesmo chamado de dois lugares ao mesmo tempo (ex.: a rota e um
 * reprocessamento).
 *
 * Nunca lança por falha de SMTP — o desfecho vem no retorno.
 */
export async function deliverQueueEnteredEmail(
  ticketId: string,
  now: Date = new Date(),
): Promise<TicketQueueEmailOutcome> {
  const ticket = await prisma.ticket.findFirst({
    where: { id: ticketId, deletedAt: null },
  });
  if (!ticket) return { outcome: "NOT_FOUND" };

  await ensureTicketEmailDelivery(ticketId, "QUEUE_ENTERED");

  const claim = await prisma.$transaction((tx) =>
    claimTicketEmailAttempt(tx, ticket, "QUEUE_ENTERED", "CREATE", null, now),
  );
  switch (claim.kind) {
    case "NOT_FOUND":
      return { outcome: "NOT_FOUND" };
    case "ALREADY_SENT":
      return { outcome: "ALREADY_SENT" };
    case "IN_PROGRESS":
      return { outcome: "IN_PROGRESS" };
    case "CLAIMED":
      break;
  }

  const finalizar = (
    entrega: Parameters<typeof finalizeTicketEmailDelivery>[3],
    tentativa: Parameters<typeof finalizeTicketEmailDelivery>[4],
  ) =>
    finalizeTicketEmailDelivery(
      ticketId,
      "QUEUE_ENTERED",
      claim.attemptId,
      entrega,
      tentativa,
    );

  // A Task do chamado, se houver — `getTicketQueueBlock` precisa saber se
  // já começou (não deveria, num chamado que acabou de entrar, mas a
  // função não assume: lê o dado de verdade, como `getTicket` já faz).
  const task = ticket.taskId
    ? await prisma.task.findUnique({
        where: { id: ticket.taskId },
        select: { startedAt: true },
      })
    : null;

  const block = await getTicketQueueBlock(ticket, task?.startedAt ?? null, now);
  if (!block.inQueue || block.position === null || !block.predictedStartAt) {
    await finalizar(
      { status: "SKIPPED", lastError: FORA_DA_FILA_MESSAGE, claimedAt: null },
      { finishedAt: now, outcome: "SKIPPED" },
    );
    return { outcome: "SKIPPED", message: FORA_DA_FILA_MESSAGE };
  }

  const form = getTicketForm(ticket.space);
  if (!form) {
    await finalizar(
      {
        status: "SKIPPED",
        lastError: SEM_FORMULARIO_MESSAGE,
        claimedAt: null,
      },
      { finishedAt: now, outcome: "SKIPPED" },
    );
    return { outcome: "SKIPPED", message: SEM_FORMULARIO_MESSAGE };
  }

  let falha: string | null = null;
  let deferred = false;
  try {
    const cfg = await brandedConfig(ticket.space, form, ticket.projectPlanId);
    const outcome = await sendAutomaticEmail({
      eventKey: "ticket.queue_entered",
      tenantId: ticket.tenantId,
      space: ticket.space,
      idempotencyKey: `ticket.queue_entered:${ticketId}`,
      eventOccurredAt: now,
      clientId: ticket.clientId,
      ticketId: ticket.id,
      to: ticket.requesterEmail,
      subject: queueEnteredSubject(ticket, cfg),
      html: renderQueueEnteredEmail(ticket, cfg, {
        position: block.position,
        predictedStartAt: new Date(block.predictedStartAt),
      }),
      recipientHint: {
        kind: "ticket_requester",
        ticketId: ticket.id,
      },
      sideEffects: [
        {
          kind: "finalize_ticket_email",
          ticketId,
          emailKind: "QUEUE_ENTERED",
          attemptId: claim.attemptId,
        },
      ],
    });
    if (outcome.kind === "QUEUED") {
      deferred = true;
    } else if (outcome.kind === "FAILED") {
      falha = outcome.error;
    } else if (
      outcome.kind === "SKIPPED" &&
      outcome.reason === "already_sent"
    ) {
      return { outcome: "ALREADY_SENT" };
    } else if (outcome.kind === "SKIPPED") {
      falha = outcome.reason;
    }
  } catch (error) {
    falha = error instanceof Error ? error.message : String(error);
  }

  if (deferred) {
    await finalizar(
      {
        status: "PENDING",
        attemptedAt: now,
        lastError: "aguardando_horario_comercial",
        claimedAt: null,
      },
      {
        finishedAt: now,
        outcome: "SKIPPED",
        errorCategory: "aguardando_horario_comercial",
      },
    );
    return { outcome: "SENT" };
  }

  if (falha === null) {
    // SMTP OK — sideEffect já finalizou TicketEmailDelivery quando gated;
    // reforça SENT se o sideEffect não rodou (caminho legado).
    const row = await prisma.ticketEmailDelivery.findUnique({
      where: { ticketId_kind: { ticketId, kind: "QUEUE_ENTERED" } },
      select: { status: true },
    });
    if (row?.status !== "SENT") {
      await finalizar(
        {
          status: "SENT",
          sentAt: now,
          attemptedAt: now,
          attempts: { increment: 1 },
          lastError: null,
          claimedAt: null,
        },
        { finishedAt: now, outcome: "SENT" },
      );
    }
    return { outcome: "SENT" };
  }

  // Só a CATEGORIA acionável vai para o banco e para a tela — nunca o erro
  // cru do SMTP.
  const categoria = describeEmailFailure(falha);
  const gravado = await finalizar(
    {
      status: "FAILED",
      attemptedAt: now,
      attempts: { increment: 1 },
      lastError: categoria,
      claimedAt: null,
    },
    { finishedAt: now, outcome: "FAILED", errorCategory: categoria },
  );
  await logWarn({
    scope: "tickets-fila",
    action: "falha-envio-queue-entered",
    message: "Aviso de entrada na fila não foi aceito pelo SMTP.",
    tenantId: ticket.tenantId,
    space: ticket.space,
    metadata: { ticketId, attempts: gravado.attempts },
  });
  return { outcome: "FAILED", message: categoria };
}

/**
 * Aviso `EXECUTION_STARTED` ao solicitante — 2C, etapa 8
 * (`docs/tickets-2c-fila-sla.md`, seção 3.7). `Task.startedAt` só é
 * detectado pela varredura (`queue-sweep.ts`); nenhuma rota síncrona chama
 * esta função (nenhuma cria a Task — ver a nota da etapa 7 em
 * `queue-entry.ts`, `isImmediateQueueEntry`).
 *
 * Mesmo motor de `deliverQueueEnteredEmail` (reserva por CAS de
 * `ticket-email-delivery.ts`), sem posição/previsão — o atendimento já
 * começou, então a simulação de fila não se aplica mais.
 *
 * **Nunca avisa um chamado legado** (`queueEnteredAt` nulo, D16): sem entrada
 * na fila registrada, não há aviso de fila — mesma regra de `QUEUE_ENTERED`
 * (seção 3.7, "Não geram e-mail... qualquer chamado com `queueEnteredAt`
 * nulo"). A varredura já filtra por isso na consulta; esta checagem aqui é
 * defesa em profundidade, não a única barreira.
 *
 * Nunca lança por falha de SMTP — o desfecho vem no retorno.
 */
export async function deliverExecutionStartedEmail(
  ticketId: string,
  now: Date = new Date(),
): Promise<TicketQueueEmailOutcome> {
  const ticket = await prisma.ticket.findFirst({
    where: { id: ticketId, deletedAt: null },
  });
  if (!ticket) return { outcome: "NOT_FOUND" };

  await ensureTicketEmailDelivery(ticketId, "EXECUTION_STARTED");

  const claim = await prisma.$transaction((tx) =>
    claimTicketEmailAttempt(
      tx,
      ticket,
      "EXECUTION_STARTED",
      "CREATE",
      null,
      now,
    ),
  );
  switch (claim.kind) {
    case "NOT_FOUND":
      return { outcome: "NOT_FOUND" };
    case "ALREADY_SENT":
      return { outcome: "ALREADY_SENT" };
    case "IN_PROGRESS":
      return { outcome: "IN_PROGRESS" };
    case "CLAIMED":
      break;
  }

  const finalizar = (
    entrega: Parameters<typeof finalizeTicketEmailDelivery>[3],
    tentativa: Parameters<typeof finalizeTicketEmailDelivery>[4],
  ) =>
    finalizeTicketEmailDelivery(
      ticketId,
      "EXECUTION_STARTED",
      claim.attemptId,
      entrega,
      tentativa,
    );

  if (!ticket.queueEnteredAt) {
    await finalizar(
      { status: "SKIPPED", lastError: LEGADO_MESSAGE, claimedAt: null },
      { finishedAt: now, outcome: "SKIPPED" },
    );
    return { outcome: "SKIPPED", message: LEGADO_MESSAGE };
  }

  const form = getTicketForm(ticket.space);
  if (!form) {
    await finalizar(
      {
        status: "SKIPPED",
        lastError: SEM_FORMULARIO_MESSAGE,
        claimedAt: null,
      },
      { finishedAt: now, outcome: "SKIPPED" },
    );
    return { outcome: "SKIPPED", message: SEM_FORMULARIO_MESSAGE };
  }

  let falha: string | null = null;
  let deferred = false;
  try {
    const cfg = await brandedConfig(ticket.space, form, ticket.projectPlanId);
    const outcome = await sendAutomaticEmail({
      eventKey: "ticket.execution_started",
      tenantId: ticket.tenantId,
      space: ticket.space,
      idempotencyKey: `ticket.execution_started:${ticketId}`,
      eventOccurredAt: now,
      clientId: ticket.clientId,
      ticketId: ticket.id,
      to: ticket.requesterEmail,
      subject: executionStartedSubject(ticket, cfg),
      html: renderExecutionStartedEmail(ticket, cfg),
      recipientHint: {
        kind: "ticket_requester",
        ticketId: ticket.id,
      },
      sideEffects: [
        {
          kind: "finalize_ticket_email",
          ticketId,
          emailKind: "EXECUTION_STARTED",
          attemptId: claim.attemptId,
        },
      ],
    });
    if (outcome.kind === "QUEUED") {
      deferred = true;
    } else if (outcome.kind === "FAILED") {
      falha = outcome.error;
    } else if (
      outcome.kind === "SKIPPED" &&
      outcome.reason === "already_sent"
    ) {
      return { outcome: "ALREADY_SENT" };
    } else if (outcome.kind === "SKIPPED") {
      falha = outcome.reason;
    }
  } catch (error) {
    falha = error instanceof Error ? error.message : String(error);
  }

  if (deferred) {
    await finalizar(
      {
        status: "PENDING",
        attemptedAt: now,
        lastError: "aguardando_horario_comercial",
        claimedAt: null,
      },
      {
        finishedAt: now,
        outcome: "SKIPPED",
        errorCategory: "aguardando_horario_comercial",
      },
    );
    return { outcome: "SENT" };
  }

  if (falha === null) {
    const row = await prisma.ticketEmailDelivery.findUnique({
      where: { ticketId_kind: { ticketId, kind: "EXECUTION_STARTED" } },
      select: { status: true },
    });
    if (row?.status !== "SENT") {
      await finalizar(
        {
          status: "SENT",
          sentAt: now,
          attemptedAt: now,
          attempts: { increment: 1 },
          lastError: null,
          claimedAt: null,
        },
        { finishedAt: now, outcome: "SENT" },
      );
    }
    return { outcome: "SENT" };
  }

  const categoria = describeEmailFailure(falha);
  const gravado = await finalizar(
    {
      status: "FAILED",
      attemptedAt: now,
      attempts: { increment: 1 },
      lastError: categoria,
      claimedAt: null,
    },
    { finishedAt: now, outcome: "FAILED", errorCategory: categoria },
  );
  await logWarn({
    scope: "tickets-fila",
    action: "falha-envio-execution-started",
    message: "Aviso de início de atendimento não foi aceito pelo SMTP.",
    tenantId: ticket.tenantId,
    space: ticket.space,
    metadata: { ticketId, attempts: gravado.attempts },
  });
  return { outcome: "FAILED", message: categoria };
}
