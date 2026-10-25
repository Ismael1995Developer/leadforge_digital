/**
 * Consolidação aprovada de faturas emitidas e não pagas.
 *
 * Fluxo (cada passo é uma ação separada, com permissão própria):
 *   proposta (PENDING_APPROVAL) → aprovação (APPROVED) → emissão (EXECUTED)
 *   rejeição (REJECTED) | expiração (EXPIRED, quando o estado financeiro muda)
 *
 * Garantias:
 * - nada é alterado antes da EMISSÃO; propor, aprovar e rejeitar só gravam a
 *   própria proposta;
 * - aprovar e emitir REVALIDAM o estado financeiro (fingerprint); mudou →
 *   EXPIRED e nova revisão;
 * - a emissão é UMA transação: fatura nova + origens canceladas (com
 *   `consolidatedIntoId`) + fechamentos reapontados + proposta EXECUTED. Se
 *   qualquer gravação condicional não casar, tudo desfaz — nunca duas
 *   cobranças exigíveis para a mesma dívida;
 * - mesma trava por cliente do fechamento por horas (`billingClientLockKey`);
 * - pagamento que chegue depois fica no `Payment` e entra em "a conciliar";
 * - a emissão só roda com `INVOICE_CONSOLIDATION_ENABLED=true`;
 * - quem decide é humano autenticado por sessão: a rota recusa chave de
 *   agente e exige papel administrador.
 *
 * Fatura com recebimento parcial é INELEGÍVEL nesta fase (ver rules).
 */

import { Prisma } from "@prisma/client";
import type { InvoiceConsolidation } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from "@/lib/api-errors";
import { recordActivity } from "@/lib/auditoria/repository";
import { logWarn } from "@/lib/observability/logger";
import { billingClientLockKey } from "@/lib/faturamento-horas/frozen";
import { IN_FLIGHT_PAYMENT_STATUSES } from "@/lib/pagamentos/types";
import { isSensitiveInvoice } from "./sensitive";
import {
  buildSnapshot,
  fingerprintOf,
  ineligibleReason,
  invoiceConsolidationEnabled,
  MAX_INVOICES,
  MIN_INVOICES,
  type ConsolidationInvoiceFacts,
  type ConsolidationSnapshot,
  type IneligibleReason,
} from "./consolidation-rules";

type Db = typeof prisma | Prisma.TransactionClient;

export interface ConsolidationActor {
  id: string;
  name?: string | null;
}

export interface ConsolidationScope {
  tenantId: string;
  space: string;
}

export const CONSOLIDATION_DISABLED_MESSAGE =
  "A emissão de consolidação está desativada neste ambiente.";

const cents = (v: Prisma.Decimal | number | null | undefined): number | null =>
  v == null ? null : Math.round(Number(v) * 100);

async function lock(
  tx: Prisma.TransactionClient,
  scope: ConsolidationScope,
  clientId: string,
): Promise<void> {
  const key = billingClientLockKey(scope.tenantId, scope.space, clientId);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
}

/** Fatos das faturas pedidas, SEMPRE restritos a tenant e espaço. */
async function loadFacts(
  db: Db,
  scope: ConsolidationScope,
  invoiceIds: string[],
): Promise<ConsolidationInvoiceFacts[]> {
  if (!invoiceIds.length) return [];
  const [invoices, runs, inFlight] = await Promise.all([
    db.invoice.findMany({
      where: {
        id: { in: invoiceIds },
        tenantId: scope.tenantId,
        space: scope.space,
      },
    }),
    db.billingRun.findMany({
      where: {
        tenantId: scope.tenantId,
        space: scope.space,
        invoiceId: { in: invoiceIds },
      },
      select: {
        id: true,
        invoiceId: true,
        status: true,
        totalAmountCents: true,
      },
    }),
    db.payment.findMany({
      where: {
        tenantId: scope.tenantId,
        status: { in: [...IN_FLIGHT_PAYMENT_STATUSES] },
        reference: { in: invoiceIds.map((id) => `invoice:${id}`) },
      },
      select: { reference: true },
    }),
  ]);
  const inFlightBy = new Map<string, number>();
  for (const p of inFlight) {
    const id = (p.reference as string).slice("invoice:".length);
    inFlightBy.set(id, (inFlightBy.get(id) ?? 0) + 1);
  }
  return invoices.map((i) => ({
    id: i.id,
    clientId: i.clientId,
    type: i.type,
    status: i.status,
    amountCents: cents(i.amount) ?? 0,
    paidAmountCents: cents(i.paidAmount),
    paymentId: i.paymentId,
    billingRunId: i.billingRunId,
    deletedAt: i.deletedAt,
    consolidatedIntoId: i.consolidatedIntoId,
    recurring: i.recurring,
    contractId: i.contractId,
    proposalId: i.proposalId,
    isInitialCharge: i.isInitialCharge,
    sensitive: isSensitiveInvoice({
      description: i.description,
      category: i.category,
      userSpaceRoleId: i.userSpaceRoleId,
      confidential: i.confidential,
    }),
    dueDate: i.dueDate,
    updatedAt: i.updatedAt,
    runs: runs
      .filter((r) => r.invoiceId === i.id)
      .map((r) => ({
        id: r.id,
        status: r.status,
        totalAmountCents: r.totalAmountCents,
      })),
    inFlightPayments: inFlightBy.get(i.id) ?? 0,
  }));
}

export interface ConsolidationPreview {
  clientId: string;
  eligible: string[];
  ineligible: Array<{
    invoiceId: string;
    reason: IneligibleReason | "NOT_FOUND";
  }>;
  totalCents: number;
  fingerprint: string;
  snapshot: ConsolidationSnapshot;
}

/** Prévia somente leitura: nada é gravado. */
export async function previewConsolidation(
  scope: ConsolidationScope,
  input: { clientId: string; sourceInvoiceIds: string[] },
  db: Db = prisma,
): Promise<ConsolidationPreview> {
  const ids = [...new Set(input.sourceInvoiceIds)];
  const facts = await loadFacts(db, scope, ids);
  const byId = new Map(facts.map((f) => [f.id, f]));
  const eligible: ConsolidationInvoiceFacts[] = [];
  const ineligible: ConsolidationPreview["ineligible"] = [];
  for (const id of ids) {
    const f = byId.get(id);
    if (!f) {
      ineligible.push({ invoiceId: id, reason: "NOT_FOUND" });
      continue;
    }
    const reason = ineligibleReason(f, input.clientId);
    if (reason) ineligible.push({ invoiceId: id, reason });
    else eligible.push(f);
  }
  const snapshot = buildSnapshot(input.clientId, eligible);
  return {
    clientId: input.clientId,
    eligible: eligible.map((f) => f.id),
    ineligible,
    totalCents: snapshot.totalCents,
    fingerprint: fingerprintOf(eligible),
    snapshot,
  };
}

export interface ConsolidationDTO {
  id: string;
  clientId: string;
  status: InvoiceConsolidation["status"];
  sourceInvoiceIds: string[];
  totalCents: number;
  dueDate: string;
  resultInvoiceId: string | null;
  createdAt: string;
  decidedAt: string | null;
  executedAt: string | null;
  revertedAt: string | null;
  expiredReason: string | null;
  snapshot: ConsolidationSnapshot;
}

function toDTO(r: InvoiceConsolidation): ConsolidationDTO {
  return {
    id: r.id,
    clientId: r.clientId,
    status: r.status,
    sourceInvoiceIds: r.sourceInvoiceIds,
    totalCents: r.totalCents,
    dueDate: r.dueDate.toISOString(),
    resultInvoiceId: r.resultInvoiceId,
    createdAt: r.createdAt.toISOString(),
    decidedAt: r.decidedAt?.toISOString() ?? null,
    executedAt: r.executedAt?.toISOString() ?? null,
    revertedAt: r.revertedAt?.toISOString() ?? null,
    expiredReason: r.expiredReason,
    snapshot: r.snapshot as unknown as ConsolidationSnapshot,
  };
}

async function audit(
  scope: ConsolidationScope,
  actor: ConsolidationActor,
  type:
    | "INVOICE_CONSOLIDATION_PROPOSED"
    | "INVOICE_CONSOLIDATION_APPROVED"
    | "INVOICE_CONSOLIDATION_REJECTED"
    | "INVOICE_CONSOLIDATION_EXPIRED"
    | "INVOICE_CONSOLIDATION_EXECUTED"
    | "INVOICE_CONSOLIDATION_REVERTED",
  id: string,
  changes: Array<{ field: string; from: unknown; to: unknown }>,
): Promise<void> {
  await recordActivity({
    tenantId: scope.tenantId,
    userId: actor.id,
    actorName: actor.name ?? null,
    space: scope.space,
    type,
    module: "financeiro",
    entity: "InvoiceConsolidation",
    entityId: id,
    changes,
  });
}

const SELECT_ERR = "Proposta de consolidação não encontrada.";

async function loadOwn(
  db: Db,
  scope: ConsolidationScope,
  id: string,
): Promise<InvoiceConsolidation> {
  const row = await db.invoiceConsolidation.findFirst({
    where: { id, tenantId: scope.tenantId, space: scope.space },
  });
  if (!row) throw new NotFoundError(SELECT_ERR);
  return row;
}

// --------------------------------------------------------------- propor

export async function proposeConsolidation(
  scope: ConsolidationScope,
  actor: ConsolidationActor,
  input: { clientId: string; sourceInvoiceIds: string[]; dueDate: string },
): Promise<ConsolidationDTO> {
  const ids = [...new Set(input.sourceInvoiceIds)];
  if (ids.length < MIN_INVOICES) {
    throw new BadRequestError(
      `Selecione ao menos ${MIN_INVOICES} faturas para consolidar.`,
    );
  }
  if (ids.length > MAX_INVOICES) {
    throw new BadRequestError(
      `No máximo ${MAX_INVOICES} faturas por proposta.`,
    );
  }
  const dueDate = new Date(`${input.dueDate}T12:00:00.000Z`);
  if (Number.isNaN(dueDate.getTime())) {
    throw new BadRequestError("Vencimento inválido.");
  }

  let row: InvoiceConsolidation;
  try {
    row = await prisma.$transaction(async (tx) => {
      const client = await tx.client.findFirst({
        where: {
          id: input.clientId,
          tenantId: scope.tenantId,
          space: scope.space,
          deletedAt: null,
        },
        select: { id: true },
      });
      if (!client)
        throw new NotFoundError("Cliente não encontrado neste espaço.");
      await lock(tx, scope, input.clientId);
      const preview = await previewConsolidation(
        scope,
        { clientId: input.clientId, sourceInvoiceIds: ids },
        tx,
      );
      if (preview.ineligible.length) {
        throw new ConflictError(
          `Há faturas que não podem ser consolidadas: ${preview.ineligible
            .map((i) => `${i.invoiceId} (${i.reason})`)
            .join(", ")}.`,
        );
      }
      return tx.invoiceConsolidation.create({
        data: {
          tenantId: scope.tenantId,
          space: scope.space,
          clientId: input.clientId,
          sourceInvoiceIds: preview.eligible,
          snapshot: preview.snapshot as unknown as Prisma.InputJsonValue,
          fingerprint: preview.fingerprint,
          totalCents: preview.totalCents,
          dueDate,
          createdById: actor.id,
        },
      });
    });
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      throw new ConflictError(
        "Já existe uma proposta de consolidação aberta para este cliente.",
      );
    }
    throw err;
  }
  await audit(scope, actor, "INVOICE_CONSOLIDATION_PROPOSED", row.id, [
    { field: "status", from: null, to: "PENDING_APPROVAL" },
    { field: "faturas", from: null, to: row.sourceInvoiceIds.length },
  ]);
  return toDTO(row);
}

// ----------------------------------------------------- revalidar / expirar

type Revalidation =
  | { ok: true; facts: ConsolidationInvoiceFacts[] }
  | { ok: false; reason: string };

async function revalidate(
  tx: Prisma.TransactionClient,
  scope: ConsolidationScope,
  row: InvoiceConsolidation,
): Promise<Revalidation> {
  const facts = await loadFacts(tx, scope, row.sourceInvoiceIds);
  if (facts.length !== row.sourceInvoiceIds.length) {
    return { ok: false, reason: "Alguma fatura de origem não existe mais." };
  }
  for (const f of facts) {
    const reason = ineligibleReason(f, row.clientId);
    if (reason) {
      return {
        ok: false,
        reason: `Fatura ${f.id} deixou de ser elegível (${reason}).`,
      };
    }
  }
  if (fingerprintOf(facts) !== row.fingerprint) {
    return {
      ok: false,
      reason: "O estado financeiro das faturas mudou desde a proposta.",
    };
  }
  return { ok: true, facts };
}

async function expire(
  tx: Prisma.TransactionClient,
  row: InvoiceConsolidation,
  reason: string,
  now: Date,
): Promise<void> {
  await tx.invoiceConsolidation.updateMany({
    where: {
      id: row.id,
      status: { in: ["PENDING_APPROVAL", "APPROVED"] },
    },
    data: { status: "EXPIRED", expiredAt: now, expiredReason: reason },
  });
}

// -------------------------------------------------------------- aprovar

export type DecisionOutcome =
  | { outcome: "APPROVED"; consolidation: ConsolidationDTO }
  | { outcome: "EXPIRED"; reason: string; consolidation: ConsolidationDTO };

export async function approveConsolidation(
  scope: ConsolidationScope,
  actor: ConsolidationActor,
  id: string,
): Promise<DecisionOutcome> {
  const head = await loadOwn(prisma, scope, id);
  const now = new Date();
  const result = await prisma.$transaction(async (tx) => {
    await lock(tx, scope, head.clientId);
    const row = await loadOwn(tx, scope, id);
    if (row.status !== "PENDING_APPROVAL") {
      throw new ConflictError(
        `A proposta está ${row.status} e não pode ser aprovada.`,
      );
    }
    const check = await revalidate(tx, scope, row);
    if (!check.ok) {
      await expire(tx, row, check.reason, now);
      return { expired: check.reason };
    }
    const claim = await tx.invoiceConsolidation.updateMany({
      where: { id: row.id, status: "PENDING_APPROVAL" },
      data: {
        status: "APPROVED",
        decidedById: actor.id,
        decidedAt: now,
      },
    });
    if (claim.count !== 1) {
      throw new ConflictError("A proposta mudou — atualize a tela.");
    }
    return { expired: null };
  });
  const fresh = await loadOwn(prisma, scope, id);
  if (result.expired) {
    await audit(scope, actor, "INVOICE_CONSOLIDATION_EXPIRED", id, [
      { field: "status", from: head.status, to: "EXPIRED" },
    ]);
    return {
      outcome: "EXPIRED",
      reason: result.expired,
      consolidation: toDTO(fresh),
    };
  }
  await audit(scope, actor, "INVOICE_CONSOLIDATION_APPROVED", id, [
    { field: "status", from: "PENDING_APPROVAL", to: "APPROVED" },
  ]);
  return { outcome: "APPROVED", consolidation: toDTO(fresh) };
}

// ------------------------------------------------------------- rejeitar

export async function rejectConsolidation(
  scope: ConsolidationScope,
  actor: ConsolidationActor,
  id: string,
  reason?: string | null,
): Promise<ConsolidationDTO> {
  const head = await loadOwn(prisma, scope, id);
  const trimmed = reason?.trim().slice(0, 500) || null;
  const claim = await prisma.invoiceConsolidation.updateMany({
    where: {
      id,
      tenantId: scope.tenantId,
      space: scope.space,
      status: { in: ["PENDING_APPROVAL", "APPROVED"] },
    },
    data: {
      status: "REJECTED",
      decidedById: actor.id,
      decidedAt: new Date(),
      decisionReason: trimmed,
    },
  });
  if (claim.count !== 1) {
    throw new ConflictError(
      `A proposta está ${head.status} e não pode ser recusada.`,
    );
  }
  await audit(scope, actor, "INVOICE_CONSOLIDATION_REJECTED", id, [
    { field: "status", from: head.status, to: "REJECTED" },
  ]);
  return toDTO(await loadOwn(prisma, scope, id));
}

// --------------------------------------------------------------- emitir

export type ExecuteOutcome =
  | {
      outcome: "EXECUTED" | "ALREADY_EXECUTED";
      consolidation: ConsolidationDTO;
      invoiceId: string;
    }
  | { outcome: "EXPIRED"; reason: string; consolidation: ConsolidationDTO };

export async function executeConsolidation(
  scope: ConsolidationScope,
  actor: ConsolidationActor,
  id: string,
  env: Record<string, string | undefined> = process.env,
): Promise<ExecuteOutcome> {
  // Flag ANTES de qualquer leitura de efeito: desligada, nada acontece.
  if (!invoiceConsolidationEnabled(env)) {
    throw new ConflictError(CONSOLIDATION_DISABLED_MESSAGE);
  }
  const head = await loadOwn(prisma, scope, id);
  const now = new Date();

  const result = await prisma.$transaction(
    async (tx) => {
      await lock(tx, scope, head.clientId);
      const row = await loadOwn(tx, scope, id);
      if (row.status === "EXECUTED" && row.resultInvoiceId && !row.revertedAt) {
        return { kind: "already" as const, invoiceId: row.resultInvoiceId };
      }
      if (row.status !== "APPROVED") {
        throw new ConflictError(
          `A proposta está ${row.status}; só uma proposta aprovada é emitida.`,
        );
      }
      const check = await revalidate(tx, scope, row);
      if (!check.ok) {
        await expire(tx, row, check.reason, now);
        return { kind: "expired" as const, reason: check.reason };
      }

      // Âncora = fechamento de período mais antigo entre todas as origens.
      const runIds = check.facts.flatMap((f) => f.runs.map((r) => r.id));
      const oldest = await tx.billingRun.findFirst({
        where: { id: { in: runIds } },
        orderBy: { periodStart: "asc" },
        select: { id: true },
      });

      const created = await tx.invoice.create({
        data: {
          tenantId: scope.tenantId,
          space: scope.space,
          clientId: row.clientId,
          type: "RECEIVABLE",
          description: `Consolidação de ${check.facts.length} faturas de horas`,
          amount: new Prisma.Decimal(row.totalCents).div(100),
          dueDate: row.dueDate,
          status: "PENDING",
          category: "Serviços por hora",
          notes: `Consolidação aprovada ${row.id}.`,
          createdById: actor.id,
        },
        select: { id: true },
      });

      // Origens: saem da exigibilidade (CANCELLED + consolidatedIntoId).
      // Condicional ao estado lido (inclusive `updatedAt`): se um pagamento,
      // uma edição ou um cancelamento passou no meio, nada casa e TUDO desfaz.
      for (const f of check.facts) {
        const moved = await tx.invoice.updateMany({
          where: {
            id: f.id,
            tenantId: scope.tenantId,
            space: scope.space,
            status: "PENDING",
            paymentId: null,
            paidAmount: null,
            deletedAt: null,
            consolidatedIntoId: null,
            updatedAt: f.updatedAt,
          },
          data: {
            status: "CANCELLED",
            cancelledAt: now,
            cancelledById: actor.id,
            cancelReason: `Consolidada na fatura ${created.id} (proposta ${row.id}).`,
            consolidatedIntoId: created.id,
            billingRunId: null,
          },
        });
        if (moved.count !== 1) {
          throw new ConflictError(
            "Uma fatura de origem mudou durante a emissão — nada foi alterado.",
          );
        }
      }
      if (runIds.length) {
        const rebound = await tx.billingRun.updateMany({
          where: {
            id: { in: runIds },
            tenantId: scope.tenantId,
            space: scope.space,
            invoiceId: { in: row.sourceInvoiceIds },
          },
          data: { invoiceId: created.id },
        });
        if (rebound.count !== runIds.length) {
          throw new ConflictError(
            "Os fechamentos mudaram durante a emissão — nada foi alterado.",
          );
        }
        if (oldest) {
          await tx.invoice.update({
            where: { id: created.id },
            data: { billingRunId: oldest.id },
          });
        }
      }
      const done = await tx.invoiceConsolidation.updateMany({
        where: { id: row.id, status: "APPROVED" },
        data: {
          status: "EXECUTED",
          executedById: actor.id,
          executedAt: now,
          resultInvoiceId: created.id,
        },
      });
      if (done.count !== 1) {
        throw new ConflictError("A proposta mudou — nada foi alterado.");
      }
      return { kind: "executed" as const, invoiceId: created.id };
    },
    { timeout: 30_000, maxWait: 10_000 },
  );

  const fresh = await loadOwn(prisma, scope, id);
  if (result.kind === "expired") {
    await audit(scope, actor, "INVOICE_CONSOLIDATION_EXPIRED", id, [
      { field: "status", from: head.status, to: "EXPIRED" },
    ]);
    return {
      outcome: "EXPIRED",
      reason: result.reason,
      consolidation: toDTO(fresh),
    };
  }
  if (result.kind === "already") {
    return {
      outcome: "ALREADY_EXECUTED",
      consolidation: toDTO(fresh),
      invoiceId: result.invoiceId,
    };
  }
  await audit(scope, actor, "INVOICE_CONSOLIDATION_EXECUTED", id, [
    { field: "status", from: "APPROVED", to: "EXECUTED" },
    { field: "invoiceId", from: null, to: result.invoiceId },
    { field: "faturas", from: null, to: fresh.sourceInvoiceIds.length },
  ]);
  // Efeito colateral que não pode derrubar a emissão: reavaliar bloqueio.
  try {
    const { reevaluateClientBillingBlock } = await import(
      "@/lib/clientes/blocking"
    );
    await reevaluateClientBillingBlock(fresh.clientId);
  } catch (error) {
    await logWarn({
      scope: "financeiro",
      action: "consolidation-block-reevaluation",
      message: "Consolidação emitida, mas a reavaliação de bloqueio falhou.",
      tenantId: scope.tenantId,
      space: scope.space,
      metadata: { consolidationId: id },
      error,
    });
  }
  return {
    outcome: "EXECUTED",
    consolidation: toDTO(fresh),
    invoiceId: result.invoiceId,
  };
}

// -------------------------------------------------------------- reverter

/**
 * Desfaz uma consolidação EXECUTED enquanto a fatura consolidada ainda está
 * PENDING, sem pagamento, sem recebimento e sem pagamento em andamento.
 * Restaura as origens a partir do snapshot e cancela a consolidada; nada é
 * apagado. Depois de qualquer recebimento, o caminho é tratamento
 * administrativo — nunca reverter por cima de dinheiro.
 */
export async function revertConsolidation(
  scope: ConsolidationScope,
  actor: ConsolidationActor,
  id: string,
  reason: string,
): Promise<ConsolidationDTO> {
  const trimmed = reason.trim().slice(0, 500);
  if (!trimmed) throw new BadRequestError("Informe o motivo da reversão.");
  const head = await loadOwn(prisma, scope, id);
  const now = new Date();

  await prisma.$transaction(
    async (tx) => {
      await lock(tx, scope, head.clientId);
      const row = await loadOwn(tx, scope, id);
      if (row.status !== "EXECUTED" || !row.resultInvoiceId || row.revertedAt) {
        throw new ConflictError(
          "Só uma consolidação emitida e não revertida pode ser desfeita.",
        );
      }
      const resultId = row.resultInvoiceId;
      const result = await tx.invoice.findFirst({
        where: { id: resultId, tenantId: scope.tenantId, space: scope.space },
        select: { id: true, status: true, paymentId: true, paidAmount: true },
      });
      if (
        !result ||
        result.status !== "PENDING" ||
        result.paymentId ||
        Number(result.paidAmount ?? 0) > 0
      ) {
        throw new ConflictError(
          "A fatura consolidada já tem pagamento ou mudou de estado — a reversão exige tratamento administrativo.",
        );
      }
      const receipts = await tx.invoiceReceipt.count({
        where: { invoiceId: resultId },
      });
      const inFlight = await tx.payment.count({
        where: {
          tenantId: scope.tenantId,
          reference: `invoice:${resultId}`,
          status: { in: [...IN_FLIGHT_PAYMENT_STATUSES, "approved"] },
        },
      });
      if (receipts > 0 || inFlight > 0) {
        throw new ConflictError(
          "Há recebimento ou pagamento em andamento na fatura consolidada — reversão recusada.",
        );
      }

      const snapshot = row.snapshot as unknown as ConsolidationSnapshot;
      // 1) Cancela a consolidada e solta a âncora (para a origem recuperá-la).
      const cancelled = await tx.invoice.updateMany({
        where: { id: resultId, status: "PENDING", paymentId: null },
        data: {
          status: "CANCELLED",
          cancelledAt: now,
          cancelledById: actor.id,
          cancelReason: `Consolidação revertida: ${trimmed}`,
          billingRunId: null,
        },
      });
      if (cancelled.count !== 1) {
        throw new ConflictError(
          "A fatura consolidada mudou — nada foi alterado.",
        );
      }
      // 2) Restaura cada origem e devolve os fechamentos a ela.
      for (const src of snapshot.invoices) {
        const restored = await tx.invoice.updateMany({
          where: {
            id: src.id,
            tenantId: scope.tenantId,
            space: scope.space,
            consolidatedIntoId: resultId,
          },
          data: {
            status: "PENDING",
            cancelledAt: null,
            cancelledById: null,
            cancelReason: null,
            consolidatedIntoId: null,
            billingRunId: src.billingRunId,
          },
        });
        if (restored.count !== 1) {
          throw new ConflictError(
            "Uma fatura de origem não pôde ser restaurada — nada foi alterado.",
          );
        }
        if (src.runs.length) {
          const back = await tx.billingRun.updateMany({
            where: {
              id: { in: src.runs.map((r) => r.id) },
              invoiceId: resultId,
            },
            data: { invoiceId: src.id },
          });
          if (back.count !== src.runs.length) {
            throw new ConflictError(
              "Os fechamentos mudaram — nada foi alterado.",
            );
          }
        }
      }
      await tx.invoiceConsolidation.update({
        where: { id: row.id },
        data: {
          revertedAt: now,
          revertedById: actor.id,
          revertReason: trimmed,
        },
      });
    },
    { timeout: 30_000, maxWait: 10_000 },
  );

  await audit(scope, actor, "INVOICE_CONSOLIDATION_REVERTED", id, [
    { field: "revertido", from: false, to: true },
  ]);
  return toDTO(await loadOwn(prisma, scope, id));
}

export interface ConsolidationCandidate {
  invoiceId: string;
  amountCents: number;
  dueDate: string;
  /** null = pode entrar numa proposta. */
  ineligibleReason: IneligibleReason | null;
}

/**
 * Faturas a receber ABERTAS do cliente, com a elegibilidade de cada uma —
 * para a tela montar a proposta. Somente leitura; sem dado de pagador.
 */
export async function listConsolidationCandidates(
  scope: ConsolidationScope,
  clientId: string,
): Promise<ConsolidationCandidate[]> {
  const open = await prisma.invoice.findMany({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      clientId,
      type: "RECEIVABLE",
      status: "PENDING",
      deletedAt: null,
      consolidatedIntoId: null,
    },
    orderBy: { dueDate: "asc" },
    take: 100,
    select: { id: true },
  });
  const facts = await loadFacts(
    prisma,
    scope,
    open.map((o) => o.id),
  );
  return facts
    .map((f) => ({
      invoiceId: f.id,
      amountCents: f.amountCents,
      dueDate: f.dueDate.toISOString(),
      ineligibleReason: ineligibleReason(f, clientId),
    }))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}

export async function listConsolidations(
  scope: ConsolidationScope,
  filter: { clientId?: string } = {},
): Promise<ConsolidationDTO[]> {
  const rows = await prisma.invoiceConsolidation.findMany({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      ...(filter.clientId ? { clientId: filter.clientId } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  return rows.map(toDTO);
}
