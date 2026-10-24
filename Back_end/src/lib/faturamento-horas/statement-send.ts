/**
 * Envio do relatório mensal ao Client e histórico dos envios.
 *
 * Enviar NÃO é cobrar: nada aqui cria, altera ou lê Invoice para gravar —
 * a cobrança continua sendo a ação "Gerar cobrança" do fechamento.
 *
 * Central de E-mails: evento `billing.monthly_statement` (FINANCE, SAFE_CC,
 * horário comercial) via `sendAutomaticEmail`, que grava na
 * `EmailDeliveryQueue` e só chama o SMTP dentro do expediente. O worker
 * revalida antes do SMTP: fechamento cancelado depois do agendamento não
 * sai. Idempotente por `requestId` (duplo clique / retry reaproveitam a
 * mesma linha da fila); reenvio é um pedido novo, explícito.
 *
 * A trilha (`billing.monthly_statement_sent`) guarda fechamento, modo,
 * situação, fila e destinatário MASCARADO — nunca o HTML nem o e-mail.
 */

import { prisma } from "@backend/lib/prisma";
import { BadRequestError, ConflictError } from "@backend/lib/api-errors";
import { sendAutomaticEmail } from "@backend/lib/email/automatic-delivery";
import { resolveClientPrimaryEmail } from "@backend/lib/email/functional-recipients";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import { recordActivity } from "@backend/lib/auditoria/repository";
import { isDeliverableEmail } from "@backend/lib/tickets/closure-notify";
import { maskRecipient } from "@backend/lib/tickets/communication";
import { QUEUE_STATUS } from "@backend/lib/tickets/timeline";
import { getBillingRun, type BillingActor } from "./repository";
import { loadClientStatement } from "./statement-repository";
import { INTERNAL_TERMS_MESSAGE } from "./internal-terms";
import { statementSubject, type StatementMode } from "./statement";
import type { HourlyBillingScope } from "./types";

export const STATEMENT_EVENT_KEY = "billing.monthly_statement" as const;
const TRAIL_TYPE = "billing.monthly_statement_sent" as const;
const MAX_HISTORY = 50;

const keyPrefix = (runId: string) => `${STATEMENT_EVENT_KEY}:${runId}:`;

async function financeRecipient(
  scope: HourlyBillingScope,
  clientId: string,
): Promise<string | null> {
  const { email } = await resolveClientPrimaryEmail({
    tenantId: scope.tenantId,
    space: scope.space,
    clientId,
    purpose: "FINANCE",
  });
  const to = email?.trim() ?? "";
  return isDeliverableEmail(to) ? to : null;
}

export type StatementSendOutcome = "SENT" | "QUEUED" | "FAILED" | "SKIPPED";

export async function sendClientStatement(
  scope: HourlyBillingScope,
  id: string,
  actor: BillingActor,
  input: { mode: StatementMode; requestId: string },
  now: Date = new Date(),
): Promise<{
  outcome: StatementSendOutcome;
  scheduledFor: string | null;
  recipient: string;
}> {
  const { run, statement, html, internalTermHits } = await loadClientStatement(
    scope,
    id,
    input.mode,
  );
  if (run.status !== "FINALIZED" && run.status !== "INVOICED") {
    throw new BadRequestError(
      "Só um fechamento finalizado pode ser enviado ao cliente.",
    );
  }
  if (statement.issues.length) {
    throw new ConflictError(
      "O relatório tem inconsistência com o total do fechamento; o envio foi bloqueado.",
    );
  }
  if (internalTermHits.length) {
    throw new ConflictError(INTERNAL_TERMS_MESSAGE);
  }
  const to = await financeRecipient(scope, run.clientId);
  if (!to) {
    throw new BadRequestError(
      "O cliente não tem um e-mail financeiro válido cadastrado.",
    );
  }
  const recipient = maskRecipient(to);
  const idempotencyKey = keyPrefix(run.id) + input.requestId;

  const result = await sendAutomaticEmail({
    eventKey: STATEMENT_EVENT_KEY,
    tenantId: scope.tenantId,
    space: scope.space,
    idempotencyKey,
    eventOccurredAt: now,
    clientId: run.clientId,
    to,
    subject: statementSubject(statement),
    html,
    recipientHint: {
      kind: "client_email",
      clientId: run.clientId,
      financePreferred: true,
    },
    revalidate: { kind: "billing_run_sendable", billingRunId: run.id },
    now,
  });

  const [queue, already] = await Promise.all([
    prisma.emailDeliveryQueue.findUnique({
      where: {
        tenantId_space_idempotencyKey: {
          tenantId: scope.tenantId,
          space: scope.space,
          idempotencyKey,
        },
      },
      select: { id: true },
    }),
    prisma.commercialFlowEvent.findFirst({
      where: {
        tenantId: scope.tenantId,
        space: scope.space,
        type: TRAIL_TYPE,
        metadata: { path: ["requestId"], equals: input.requestId },
      },
      select: { id: true },
    }),
  ]);
  if (!already) {
    await logCommercialEvent({
      tenantId: scope.tenantId,
      space: scope.space,
      type: TRAIL_TYPE,
      message: `Relatório financeiro de ${statement.periodLabel} enviado ao cliente.`,
      invoiceId: run.invoiceId,
      userId: actor.id,
      metadata: {
        billingRunId: run.id,
        mode: input.mode,
        outcome: result.kind,
        queueId: queue?.id ?? null,
        requestId: input.requestId,
        recipient,
      },
    });
    await recordActivity({
      tenantId: scope.tenantId,
      userId: actor.id,
      actorName: actor.name ?? null,
      space: scope.space,
      type: "REPORT_SENT",
      module: "financeiro",
      entity: "BillingRun",
      entityId: run.id,
      changes: [
        { field: "destinatario", from: null, to: recipient },
        { field: "modo", from: null, to: input.mode },
        { field: "resultado", from: null, to: result.kind },
      ],
    });
  }

  return {
    outcome: result.kind,
    scheduledFor: result.kind === "QUEUED" ? result.scheduledFor : null,
    recipient,
  };
}

export interface StatementSendItem {
  id: string;
  mode: string | null;
  recipient: string;
  author: string | null;
  createdAt: string;
  scheduledFor: string;
  sentAt: string | null;
  status: string;
  statusLabel: string;
}

export interface StatementSendsDTO {
  /** Destinatário atual, mascarado; null quando não há e-mail válido. */
  recipient: string | null;
  history: StatementSendItem[];
}

/** Histórico (fila + trilha) e destinatário atual, sem payload nem e-mail. */
export async function listClientStatementSends(
  scope: HourlyBillingScope,
  id: string,
): Promise<StatementSendsDTO> {
  const run = await getBillingRun(scope, id);
  const where = { tenantId: scope.tenantId, space: scope.space };
  const [to, queued, events] = await Promise.all([
    financeRecipient(scope, run.clientId),
    prisma.emailDeliveryQueue.findMany({
      where: {
        ...where,
        eventKey: STATEMENT_EVENT_KEY,
        idempotencyKey: { startsWith: keyPrefix(run.id) },
      },
      orderBy: { createdAt: "desc" },
      take: MAX_HISTORY,
      select: {
        id: true,
        status: true,
        createdAt: true,
        scheduledFor: true,
        sentAt: true,
      },
    }),
    prisma.commercialFlowEvent.findMany({
      where: {
        ...where,
        type: TRAIL_TYPE,
        metadata: { path: ["billingRunId"], equals: run.id },
      },
      orderBy: { createdAt: "desc" },
      take: MAX_HISTORY,
      select: { metadata: true, createdById: true },
    }),
  ]);

  const byQueue = new Map<
    string,
    { mode: string | null; recipient: string | null; authorId: string | null }
  >();
  for (const e of events) {
    const meta =
      e.metadata && typeof e.metadata === "object" && !Array.isArray(e.metadata)
        ? (e.metadata as Record<string, unknown>)
        : {};
    if (typeof meta.queueId === "string" && !byQueue.has(meta.queueId)) {
      byQueue.set(meta.queueId, {
        mode: typeof meta.mode === "string" ? meta.mode : null,
        recipient: typeof meta.recipient === "string" ? meta.recipient : null,
        authorId: e.createdById,
      });
    }
  }
  const authorIds = [
    ...new Set([...byQueue.values()].map((v) => v.authorId).filter(Boolean)),
  ] as string[];
  const users = authorIds.length
    ? await prisma.user.findMany({
        where: { id: { in: authorIds } },
        select: { id: true, name: true },
      })
    : [];
  const names = new Map(users.map((u) => [u.id, u.name]));

  return {
    recipient: to ? maskRecipient(to) : null,
    history: queued.map((q) => {
      const trail = byQueue.get(q.id);
      return {
        id: q.id,
        mode: trail?.mode ?? null,
        recipient: trail?.recipient ?? "Não disponível",
        author: trail?.authorId
          ? (names.get(trail.authorId) ?? "Usuário removido")
          : null,
        createdAt: q.createdAt.toISOString(),
        scheduledFor: q.scheduledFor.toISOString(),
        sentAt: q.sentAt?.toISOString() ?? null,
        status: q.status,
        statusLabel: QUEUE_STATUS[q.status] ?? q.status,
      };
    }),
  };
}
