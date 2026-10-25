/**
 * Fechamento por horas — ciclo de vida do BillingRun.
 *
 *   prévia (nada grava) → DRAFT → FINALIZED → [INVOICED por ação explícita]
 *                           ↘      CANCELLED      ↙ (estorno: fatura não paga)
 *
 * Duas travas contra cobrança duplicada, em camadas:
 * 1. `pg_advisory_xact_lock` por tenant+space+Client serializa gerar,
 *    recalcular, finalizar e cancelar o MESMO Client — a segunda chamada
 *    concorrente só coleta depois que a primeira gravou, e já enxerga as
 *    fontes ocupadas.
 * 2. Índice único parcial `BillingLine(tenantId, sourceType, sourceId) WHERE
 *    releasedAt IS NULL` (migration 20260929200000): mesmo que a trava seja
 *    pulada, a mesma entrada de tempo nunca fica em dois fechamentos ativos.
 *    Cancelar marca `releasedAt` e devolve a fonte.
 *
 * FINALIZED é imutável: nenhum caminho daqui edita linha, taxa ou total de um
 * fechamento finalizado. Correção depois do fechamento vira ajuste no
 * PRÓXIMO fechamento (entrada lançada depois entra no período em que foi
 * trabalhada, se ainda não fechado, ou é coletada por um fechamento novo que
 * cubra aquela data) — ver docs/financeiro-horas.md.
 *
 * Fatura (Invoice) só nasce por `invoiceBillingRun`: por ação de quem tem
 * `requireFinance("write")`, ou pelo cron mensal quando o espaço ligou o
 * lançamento automático (`hourlyBillingMonthlyAutoInvoice`) — e aí só para o
 * fechamento que o próprio cron acabou de criar. Nada aqui envia e-mail.
 */

import { Prisma } from "@prisma/client";
import type { BillingRun, BillingLine, BillingRunOrigin } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { IN_FLIGHT_PAYMENT_STATUSES } from "@/lib/pagamentos/types";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from "@/lib/api-errors";
import { recordActivity } from "@/lib/auditoria/repository";
import { assertClientNotBlocked } from "@/lib/clientes/blocking";
import { getBusinessHours } from "@/lib/empresa/repository";
import { createInvoice } from "@/lib/financeiro/repository";
import { logWarn } from "@/lib/observability/logger";
import { getPricingSettings } from "@/lib/precifica/repository";
import { getSpace, type SpaceId } from "@/lib/spaces/config";
import type { FinanceAccess } from "@/lib/financeiro/authz";
import { collectFeeItems, collectTimeItems, type Db } from "./collect";
import { diffDraftLines, STALE_DRAFT_MESSAGE } from "./draft-staleness";
import { billingClientLockKey } from "./frozen";
import {
  MONTHLY_INVOICE_DUE_DAYS,
  localDateAfter,
  previousMonthPeriod,
  resolveBillingPeriod,
  type BillingPeriod,
} from "./period";
import { buildLineDrafts, MAX_DB_INT, summarizeLines } from "./pricing";
import type {
  BillingLineDraft,
  BillingPreviewDTO,
  BillingRunDTO,
  BillingRunDetailDTO,
  BillingRunLineDTO,
  BillingRunStatus,
  HourlyBillingScope,
} from "./types";

const TX_OPTIONS = { timeout: 30_000, maxWait: 10_000 } as const;

export interface BillingActor {
  id: string | null;
  name?: string | null;
}

/** Única ponte entre o guard do Financeiro e esta camada. */
export function hourlyBillingScope(access: FinanceAccess): HourlyBillingScope {
  return {
    tenantId: access.tenantId,
    space: access.space.id,
    canSeeCost: access.sensitive,
  };
}

export function actorOf(access: FinanceAccess): BillingActor {
  return { id: access.user.id, name: access.user.name };
}

export async function lockClient(
  tx: Prisma.TransactionClient,
  scope: Pick<HourlyBillingScope, "tenantId" | "space">,
  clientId: string,
): Promise<void> {
  const key = billingClientLockKey(scope.tenantId, scope.space, clientId);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
}

function isUniqueViolation(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002"
  );
}

const DUPLICATE_MESSAGE =
  "Parte deste período já está em outro fechamento ativo. Atualize a prévia e tente de novo.";

/** O Client precisa ser do MESMO tenant e espaço — nunca confiado do client. */
export async function assertBillableClient(
  db: Db,
  scope: Pick<HourlyBillingScope, "tenantId" | "space">,
  clientId: string,
): Promise<{ id: string; companyName: string }> {
  if (getSpace(scope.space).clientScope === "NONE") {
    throw new BadRequestError(
      "Este espaço não tem clientes — o fechamento por horas não se aplica.",
    );
  }
  const client = await db.client.findFirst({
    where: {
      id: clientId,
      tenantId: scope.tenantId,
      space: scope.space,
      deletedAt: null,
    },
    select: { id: true, companyName: true },
  });
  if (!client) throw new NotFoundError("Cliente não encontrado neste espaço.");
  return client;
}

async function companyTimezone(): Promise<string> {
  return (await getBusinessHours()).timezone;
}

async function userNames(
  db: Db,
  ids: Array<string | null>,
): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))] as string[];
  if (!unique.length) return new Map();
  const users = await db.user.findMany({
    where: { id: { in: unique } },
    select: { id: true, name: true },
  });
  return new Map(users.map((u) => [u.id, u.name]));
}

function draftToDTO(
  line: BillingLineDraft,
  names: Map<string, string>,
  extra: { id: string; released: boolean },
): BillingRunLineDTO {
  return {
    ...line,
    id: extra.id,
    released: extra.released,
    sourceOccurredAt: line.sourceOccurredAt.toISOString(),
    performerName: line.performedById
      ? (names.get(line.performedById) ?? null)
      : null,
  };
}

function lineRowToDTO(
  row: BillingLine,
  names: Map<string, string>,
): BillingRunLineDTO {
  return draftToDTO(
    {
      sourceType: row.sourceType,
      sourceId: row.sourceId,
      projectPlanId: row.projectPlanId,
      ticketId: row.ticketId,
      taskId: row.taskId,
      performedById: row.performedById,
      description: row.description,
      workedSeconds: row.workedSeconds,
      hourlyRateCents: row.hourlyRateCents,
      rateSource: row.rateSource as BillingLineDraft["rateSource"],
      quantity: row.quantity,
      amountCents: row.amountCents,
      billable: row.billable,
      nonBillableReason: row.nonBillableReason,
      sourceOccurredAt: row.sourceOccurredAt,
    },
    names,
    { id: row.id, released: row.releasedAt != null },
  );
}

type RunWithClient = BillingRun & {
  client: { companyName: string };
  _count?: { lines: number };
};

function runToDTO(run: RunWithClient, lineCount?: number): BillingRunDTO {
  return {
    id: run.id,
    clientId: run.clientId,
    clientName: run.client.companyName,
    periodStartDate: run.periodStartDate,
    periodEndDate: run.periodEndDate,
    timezone: run.timezone,
    status: run.status,
    origin: run.origin,
    invoiceId: run.invoiceId,
    createdById: run.createdById,
    createdAt: run.createdAt.toISOString(),
    finalizedAt: run.finalizedAt?.toISOString() ?? null,
    invoicedAt: run.invoicedAt?.toISOString() ?? null,
    cancelledAt: run.cancelledAt?.toISOString() ?? null,
    cancelReason: run.cancelReason,
    lineCount: lineCount ?? run._count?.lines ?? 0,
    projectSeconds: run.projectSeconds,
    ticketSeconds: run.ticketSeconds,
    nonBillableSeconds: run.nonBillableSeconds,
    projectAmountCents: run.projectAmountCents,
    ticketAmountCents: run.ticketAmountCents,
    fixedFeesAmountCents: run.fixedFeesAmountCents,
    totalAmountCents: run.totalAmountCents,
  };
}

async function collectForClient(
  db: Db,
  scope: HourlyBillingScope,
  clientId: string,
  period: Pick<BillingPeriod, "periodStart" | "periodEnd">,
  /** Fechamento cujas próprias linhas não contam como "já faturadas". */
  ownRunId?: string,
) {
  const filters = {
    tenantId: scope.tenantId,
    space: scope.space,
    clientId,
    periodStart: period.periodStart,
    periodEnd: period.periodEnd,
  };
  const [timeItems, feeItems] = await Promise.all([
    collectTimeItems(db, filters),
    collectFeeItems(db, filters),
  ]);
  if (ownRunId) {
    for (const item of [...timeItems, ...feeItems]) {
      if (item.claimedRunId === ownRunId) item.claimedRunId = null;
    }
  }
  const { lines, warnings } = buildLineDrafts(timeItems, feeItems);
  return { lines, warnings, totals: summarizeLines(lines) };
}

async function audit(
  scope: HourlyBillingScope,
  actor: BillingActor,
  type:
    | "BILLING_RUN_CREATED"
    | "BILLING_RUN_RECALCULATED"
    | "BILLING_RUN_FINALIZED"
    | "BILLING_RUN_CANCELLED"
    | "BILLING_RUN_INVOICED",
  runId: string,
  changes: Array<{ field: string; from: unknown; to: unknown }>,
): Promise<void> {
  await recordActivity({
    tenantId: scope.tenantId,
    userId: actor.id,
    actorName: actor.name ?? (actor.id ? null : "Sistema"),
    space: scope.space,
    type,
    module: "financeiro",
    entity: "BillingRun",
    entityId: runId,
    changes,
  });
}

// ---------------------------------------------------------------------------
// Prévia e geração
// ---------------------------------------------------------------------------

export interface BillingRunInput {
  clientId: string;
  startDate: string;
  endDate: string;
}

/** Calcula sem gravar — o que a tela mostra antes de "Gerar rascunho". */
export async function previewBillingRun(
  scope: HourlyBillingScope,
  input: BillingRunInput,
): Promise<BillingPreviewDTO> {
  const period = resolveBillingPeriod(
    input.startDate,
    input.endDate,
    await companyTimezone(),
  );
  const client = await assertBillableClient(prisma, scope, input.clientId);
  const { lines, warnings, totals } = await collectForClient(
    prisma,
    scope,
    client.id,
    period,
  );
  const names = await userNames(
    prisma,
    lines.map((l) => l.performedById),
  );
  // Horas que ficam de fora por falta de vínculo (aviso, nunca cobrança).
  const dedicated = getSpace(scope.space).clientScope === "DEDICATED_CLIENT";
  const unlinkedAgg = await prisma.taskTimeEntry.aggregate({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      executor: { in: ["HUMAN", "AI"] },
      startedAt: { gte: period.periodStart, lt: period.periodEnd },
      task: {
        ticketId: null,
        projectPlanId: null,
        contractId: null,
        dealId: null,
        proposalId: null,
        deletedAt: null,
        ...(dedicated ? {} : { clientId: client.id }),
      },
    },
    _count: { _all: true },
    _sum: { seconds: true },
  });
  return {
    clientId: client.id,
    clientName: client.companyName,
    periodStartDate: period.periodStartDate,
    periodEndDate: period.periodEndDate,
    timezone: period.timezone,
    totals,
    lines: lines.map((l, i) =>
      draftToDTO(l, names, { id: `preview-${i}`, released: false }),
    ),
    warnings: {
      ...warnings,
      unlinked: {
        count: unlinkedAgg._count._all,
        seconds: unlinkedAgg._sum.seconds ?? 0,
      },
    },
  };
}

interface CreateOptions {
  origin?: BillingRunOrigin;
  /** Rascunho mensal: não cria se já houver um automático para o período. */
  skipIfMonthlyExists?: boolean;
  /** Rascunho mensal: só cria se houver ao menos um valor a cobrar. */
  requireBillable?: boolean;
}

/**
 * Grava um DRAFT com as linhas congeladas. Taxa, segundos e valor de cada
 * linha são o SNAPSHOT do momento: mudar a taxa depois não altera este
 * fechamento (só um "Recalcular" explícito, e só enquanto DRAFT).
 */
export async function createBillingRun(
  scope: HourlyBillingScope,
  input: BillingRunInput,
  actor: BillingActor,
  options: CreateOptions = {},
): Promise<BillingRunDTO | null> {
  const period = resolveBillingPeriod(
    input.startDate,
    input.endDate,
    await companyTimezone(),
  );
  const origin = options.origin ?? "MANUAL";

  let created: RunWithClient | null;
  try {
    created = await prisma.$transaction(async (tx) => {
      const client = await assertBillableClient(tx, scope, input.clientId);
      await lockClient(tx, scope, client.id);

      if (options.skipIfMonthlyExists) {
        const existing = await tx.billingRun.findFirst({
          where: {
            tenantId: scope.tenantId,
            space: scope.space,
            clientId: client.id,
            origin: "MONTHLY_AUTO",
            periodStartDate: period.periodStartDate,
            periodEndDate: period.periodEndDate,
          },
          select: { id: true },
        });
        if (existing) return null;
      }

      const { lines, totals } = await collectForClient(
        tx,
        scope,
        client.id,
        period,
      );
      if (options.requireBillable && totals.totalAmountCents <= 0) return null;
      if (!lines.length) {
        throw new BadRequestError(
          "Nada a fechar neste período: sem horas realizadas nem taxas fixas pendentes para este cliente.",
        );
      }

      const run = await tx.billingRun.create({
        data: {
          tenantId: scope.tenantId,
          space: scope.space,
          clientId: client.id,
          periodStartDate: period.periodStartDate,
          periodEndDate: period.periodEndDate,
          timezone: period.timezone,
          periodStart: period.periodStart,
          periodEnd: period.periodEnd,
          status: "DRAFT",
          origin,
          ...totals,
          createdById: actor.id,
        },
        include: { client: { select: { companyName: true } } },
      });
      await tx.billingLine.createMany({
        data: lines.map((l) => ({
          ...l,
          billingRunId: run.id,
          tenantId: scope.tenantId,
          space: scope.space,
          clientId: client.id,
        })),
      });
      return { ...run, _count: { lines: lines.length } };
    }, TX_OPTIONS);
  } catch (err) {
    if (isUniqueViolation(err)) throw new ConflictError(DUPLICATE_MESSAGE);
    throw err;
  }
  if (!created) return null;

  await audit(scope, actor, "BILLING_RUN_CREATED", created.id, [
    { field: "status", from: null, to: "DRAFT" },
    { field: "totalAmountCents", from: null, to: created.totalAmountCents },
  ]);
  return runToDTO(created);
}

async function loadRun(
  db: Db,
  scope: HourlyBillingScope,
  id: string,
): Promise<RunWithClient> {
  const run = await db.billingRun.findFirst({
    where: { id, tenantId: scope.tenantId, space: scope.space },
    include: {
      client: { select: { companyName: true } },
      _count: { select: { lines: true } },
    },
  });
  if (!run) throw new NotFoundError("Fechamento não encontrado.");
  return run;
}

function statusConflict(
  status: BillingRunStatus,
  action: string,
): ConflictError {
  const label: Record<BillingRunStatus, string> = {
    DRAFT: "rascunho",
    FINALIZED: "finalizado",
    INVOICED: "já cobrado",
    CANCELLED: "cancelado",
  };
  return new ConflictError(
    `Não é possível ${action} um fechamento ${label[status]}.`,
  );
}

/** Refaz a coleta de um DRAFT (ex.: taxa corrigida, hora lançada depois). */
export async function recalculateBillingRun(
  scope: HourlyBillingScope,
  id: string,
  actor: BillingActor,
): Promise<BillingRunDTO> {
  const head = await loadRun(prisma, scope, id);
  let before = 0;
  let updated: RunWithClient;
  try {
    updated = await prisma.$transaction(async (tx) => {
      await lockClient(tx, scope, head.clientId);
      const run = await loadRun(tx, scope, id);
      if (run.status !== "DRAFT")
        throw statusConflict(run.status, "recalcular");
      before = run.totalAmountCents;

      // As linhas de um DRAFT ainda não são snapshot de nada: apagá-las
      // devolve as fontes antes da nova coleta.
      await tx.billingLine.deleteMany({ where: { billingRunId: run.id } });
      const { lines, totals } = await collectForClient(
        tx,
        scope,
        run.clientId,
        run,
      );
      if (lines.length) {
        await tx.billingLine.createMany({
          data: lines.map((l) => ({
            ...l,
            billingRunId: run.id,
            tenantId: scope.tenantId,
            space: scope.space,
            clientId: run.clientId,
          })),
        });
      }
      const next = await tx.billingRun.update({
        where: { id: run.id },
        data: totals,
        include: { client: { select: { companyName: true } } },
      });
      return { ...next, _count: { lines: lines.length } };
    }, TX_OPTIONS);
  } catch (err) {
    if (isUniqueViolation(err)) throw new ConflictError(DUPLICATE_MESSAGE);
    throw err;
  }
  await audit(scope, actor, "BILLING_RUN_RECALCULATED", id, [
    { field: "totalAmountCents", from: before, to: updated.totalAmountCents },
  ]);
  return runToDTO(updated);
}

/** DRAFT → FINALIZED. Repetir sobre um finalizado devolve o estado atual. */
export async function finalizeBillingRun(
  scope: HourlyBillingScope,
  id: string,
  actor: BillingActor,
): Promise<BillingRunDTO> {
  const head = await loadRun(prisma, scope, id);
  const { run, changed } = await prisma.$transaction(async (tx) => {
    await lockClient(tx, scope, head.clientId);

    // Rascunho desatualizado nunca é finalizado: o que foi congelado precisa
    // ser o que a coleta gera agora (sessão editada, taxa ou chamado mudou).
    const draft = await loadRun(tx, scope, id);
    if (draft.status === "DRAFT") {
      const stored = await tx.billingLine.findMany({
        where: { billingRunId: id, releasedAt: null },
        select: {
          sourceType: true,
          sourceId: true,
          workedSeconds: true,
          hourlyRateCents: true,
          amountCents: true,
          billable: true,
        },
      });
      const { lines: fresh } = await collectForClient(
        tx,
        scope,
        draft.clientId,
        draft,
        id,
      );
      if (diffDraftLines(stored, fresh).length > 0) {
        throw new ConflictError(STALE_DRAFT_MESSAGE);
      }
    }

    const result = await tx.billingRun.updateMany({
      where: {
        id,
        tenantId: scope.tenantId,
        space: scope.space,
        status: "DRAFT",
      },
      data: {
        status: "FINALIZED",
        finalizedAt: new Date(),
        finalizedById: actor.id,
      },
    });
    const current = await loadRun(tx, scope, id);
    if (result.count === 0 && current.status !== "FINALIZED") {
      throw statusConflict(current.status, "finalizar");
    }
    if (result.count > 0 && current._count?.lines === 0) {
      throw new BadRequestError(
        "Fechamento sem linhas não pode ser finalizado.",
      );
    }
    return { run: current, changed: result.count > 0 };
  }, TX_OPTIONS);
  if (changed) {
    await audit(scope, actor, "BILLING_RUN_FINALIZED", id, [
      { field: "status", from: "DRAFT", to: "FINALIZED" },
      { field: "totalAmountCents", from: null, to: run.totalAmountCents },
    ]);
  }
  return runToDTO(run);
}

/**
 * Cancela DRAFT ou FINALIZED e devolve as fontes (`releasedAt`). Cancelar um
 * finalizado exige motivo — é desfazer uma apuração que alguém já validou.
 *
 * INVOICED é o ESTORNO: único caminho para desfazer a fatura de um
 * fechamento (a edição comum de Invoice recusa cancelar/excluir — ver
 * `financeiro/billing-run-invoice.ts`). Exige motivo e só vale enquanto a
 * fatura não foi paga nem tem pagamento em andamento no gateway (esse se
 * cancela antes, em Cobranças). Fatura e fechamento são cancelados na MESMA
 * transação; o registro da fatura fica, CANCELLED, como histórico.
 *
 * Fatura de VÁRIAS competências: o estorno é da fatura inteira. Todos os
 * fechamentos dela são cancelados juntos (cada um com sua trilha), e todas as
 * fontes voltam a ficar livres — nunca sobra competência presa a uma fatura
 * cancelada.
 */
export async function cancelBillingRun(
  scope: HourlyBillingScope,
  id: string,
  actor: BillingActor,
  reason?: string | null,
): Promise<BillingRunDTO> {
  const head = await loadRun(prisma, scope, id);
  const trimmed = reason?.trim() || null;
  const { run, from, invoiceChange, cancelledIds } = await prisma.$transaction(
    async (tx) => {
      await lockClient(tx, scope, head.clientId);
      const current = await loadRun(tx, scope, id);
      if (current.status === "CANCELLED") {
        return {
          run: current,
          from: null,
          invoiceChange: null,
          cancelledIds: [] as string[],
        };
      }
      if (current.status !== "DRAFT" && !trimmed) {
        throw new BadRequestError(
          current.status === "INVOICED"
            ? "Informe o motivo para estornar um fechamento já cobrado."
            : "Informe o motivo para cancelar um fechamento finalizado.",
        );
      }
      // A fatura vem do vínculo do fechamento (`invoiceId`) e, nas antigas,
      // da âncora (`Invoice.billingRunId`).
      const invoiceSelect = {
        id: true,
        status: true,
        paymentId: true,
        deletedAt: true,
        paidAmount: true,
      } as const;
      const invoice = current.invoiceId
        ? await tx.invoice.findUnique({
            where: { id: current.invoiceId },
            select: invoiceSelect,
          })
        : await tx.invoice.findUnique({
            where: { billingRunId: id },
            select: invoiceSelect,
          });
      let invoiceChange: { id: string; from: string } | null = null;
      if (invoice && current.status !== "INVOICED") {
        throw new ConflictError(
          "Este fechamento já tem cobrança gerada — atualize a tela.",
        );
      }
      if (invoice) {
        if (invoice.status === "PAID" || invoice.paymentId) {
          throw new ConflictError(
            "A fatura deste fechamento já foi paga — estorno de pagamento é tratamento administrativo, fora do sistema.",
          );
        }
        // Recebimento parcial já registrado: cancelar a fatura faria o valor
        // recebido sumir dos relatórios (cancelada vale zero) enquanto os
        // recebimentos continuam gravados. Isso é tratamento administrativo.
        const received = await tx.invoiceReceipt.count({
          where: { invoiceId: invoice.id },
        });
        if (Number(invoice.paidAmount ?? 0) > 0 || received > 0) {
          throw new ConflictError(
            "Esta fatura já recebeu pagamento (parcial) — estorno de valor recebido é tratamento administrativo, fora do sistema.",
          );
        }
        const pendingPayment = await tx.payment.findFirst({
          where: {
            reference: `invoice:${invoice.id}`,
            status: { in: [...IN_FLIGHT_PAYMENT_STATUSES] },
          },
          select: { id: true },
        });
        if (pendingPayment) {
          throw new ConflictError(
            "Há um pagamento pendente no gateway para esta fatura — cancele-o em Cobranças antes de estornar.",
          );
        }
        if (invoice.status === "PENDING" && !invoice.deletedAt) {
          // Mesmo claim condicional do settlement: se o webhook quitar a
          // fatura no meio, este update não casa e o estorno é recusado.
          const claim = await tx.invoice.updateMany({
            where: {
              id: invoice.id,
              status: "PENDING",
              paymentId: null,
              deletedAt: null,
            },
            data: { status: "CANCELLED" },
          });
          if (claim.count !== 1) {
            throw new ConflictError("A fatura mudou — atualize a tela.");
          }
          invoiceChange = { id: invoice.id, from: "PENDING" };
        }
      }

      // Todos os fechamentos da mesma fatura caem juntos.
      const group = invoice
        ? await tx.billingRun.findMany({
            where: {
              tenantId: scope.tenantId,
              space: scope.space,
              invoiceId: invoice.id,
              status: "INVOICED",
            },
            select: { id: true },
          })
        : [];
      const targetIds = [...new Set([current.id, ...group.map((g) => g.id)])];
      const now = new Date();
      for (const targetId of targetIds) {
        const result = await tx.billingRun.updateMany({
          where: {
            id: targetId,
            status: targetId === current.id ? current.status : "INVOICED",
          },
          data: {
            status: "CANCELLED",
            cancelledAt: now,
            cancelledById: actor.id,
            cancelReason: trimmed,
          },
        });
        if (result.count === 0) {
          throw new ConflictError("O fechamento mudou — atualize a tela.");
        }
      }
      await tx.billingLine.updateMany({
        where: { billingRunId: { in: targetIds }, releasedAt: null },
        data: { releasedAt: now },
      });
      return {
        run: await loadRun(tx, scope, id),
        from: current.status,
        invoiceChange,
        cancelledIds: targetIds,
      };
    },
    TX_OPTIONS,
  );
  if (from) {
    for (const runId of cancelledIds) {
      await audit(scope, actor, "BILLING_RUN_CANCELLED", runId, [
        {
          field: "status",
          from: runId === id ? from : "INVOICED",
          to: "CANCELLED",
        },
        { field: "cancelReason", from: null, to: trimmed },
        ...(invoiceChange && runId === id
          ? [
              {
                field: "invoiceStatus",
                from: invoiceChange.from,
                to: "CANCELLED",
              },
            ]
          : []),
      ]);
    }
  }
  return runToDTO(run);
}

/** Teto de competências numa mesma fatura (proteção contra erro de seleção). */
export const MAX_RUNS_PER_INVOICE = 24;

export interface InvoicedRuns {
  invoiceId: string;
  runs: BillingRunDTO[];
  /** false = repetição: a fatura já existia com este mesmo conjunto. */
  created: boolean;
}

/**
 * Gera UMA Invoice (conta a receber) para um ou vários fechamentos
 * FINALIZED do MESMO cliente. Nunca envia e-mail nem cobra no gateway: só
 * cria o lançamento PENDING em Cobranças, onde o fluxo normal assume.
 *
 * Modelo "fechamento-âncora": a fatura aponta (`Invoice.billingRunId`, único)
 * para o fechamento MAIS ANTIGO — preserva a idempotência e a trava de edição
 * que já existiam — e cada fechamento aponta a fatura (`BillingRun.invoiceId`,
 * índice comum desde a M4). Cada competência continua com seu fechamento e
 * suas linhas; a soma é o valor da fatura, em centavos inteiros.
 *
 * Recusa: cliente diferente, status ≠ FINALIZED, fechamento já em outra
 * fatura, períodos sobrepostos, total zero ou acima do limite. Repetição com
 * o mesmo conjunto devolve a mesma fatura; conjunto diferente com a mesma
 * âncora é conflito (nunca altera a fatura existente).
 */
export async function invoiceBillingRuns(
  scope: HourlyBillingScope,
  ids: string[],
  actor: BillingActor,
  input: { dueDate: string },
): Promise<InvoicedRuns> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) {
    throw new BadRequestError("Selecione ao menos um fechamento.");
  }
  if (unique.length > MAX_RUNS_PER_INVOICE) {
    throw new BadRequestError(
      `No máximo ${MAX_RUNS_PER_INVOICE} competências por fatura.`,
    );
  }
  const heads = await Promise.all(
    unique.map((id) => loadRun(prisma, scope, id)),
  );
  const clientId = heads[0].clientId;
  if (heads.some((h) => h.clientId !== clientId)) {
    throw new BadRequestError(
      "Todos os fechamentos da fatura precisam ser do mesmo cliente.",
    );
  }

  const outcome = await prisma.$transaction(async (tx) => {
    await lockClient(tx, scope, clientId);
    const runs = (
      await Promise.all(unique.map((id) => loadRun(tx, scope, id)))
    ).sort((a, b) => a.periodStart.getTime() - b.periodStart.getTime());

    // Repetição: todos já na MESMA fatura.
    const sameInvoice = runs[0].invoiceId;
    if (
      sameInvoice &&
      runs.every((r) => r.status === "INVOICED" && r.invoiceId === sameInvoice)
    ) {
      return { runs, invoiceId: sameInvoice, created: false };
    }
    for (const r of runs) {
      if (r.status !== "FINALIZED") throw statusConflict(r.status, "cobrar");
      if (r.invoiceId) {
        throw new ConflictError(
          "Um dos fechamentos já pertence a uma fatura — atualize a tela.",
        );
      }
      if (r.totalAmountCents <= 0) {
        throw new BadRequestError(
          "Fechamento sem valor a cobrar não gera cobrança.",
        );
      }
    }
    for (let i = 1; i < runs.length; i++) {
      if (runs[i].periodStart < runs[i - 1].periodEnd) {
        throw new BadRequestError(
          "Os períodos dos fechamentos se sobrepõem — uma mesma competência não entra duas vezes.",
        );
      }
    }
    const totalCents = runs.reduce((s, r) => s + r.totalAmountCents, 0);
    if (!Number.isSafeInteger(totalCents) || totalCents > MAX_DB_INT) {
      throw new BadRequestError("Total da fatura acima do limite suportado.");
    }

    const anchor = runs[0];
    let invoice: { id: string; amount: unknown } | null =
      await prisma.invoice.findUnique({
        where: { billingRunId: anchor.id },
        select: { id: true, amount: true },
      });
    if (invoice) {
      // Reconciliação de uma tentativa anterior que criou a fatura mas não
      // concluiu os vínculos: só vale se for exatamente o mesmo total.
      if (Math.round(Number(invoice.amount) * 100) !== totalCents) {
        throw new ConflictError(
          "Já existe uma fatura para a competência âncora com outro valor — revise antes de cobrar.",
        );
      }
    } else {
      await assertClientNotBlocked(clientId);
      try {
        invoice = await createInvoice(
          {
            type: "RECEIVABLE",
            description: invoiceDescription(runs),
            amount: totalCents / 100,
            dueDate: input.dueDate,
            clientId,
            category: "Serviços por hora",
            notes:
              runs.length === 1
                ? `Gerada a partir do fechamento por horas ${anchor.id}.`
                : `Gerada a partir de ${runs.length} fechamentos por horas (âncora ${anchor.id}).`,
            billingRunId: anchor.id,
          },
          actor.id ?? undefined,
          scope.space as SpaceId,
          scope.tenantId,
        );
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        invoice = await prisma.invoice.findUnique({
          where: { billingRunId: anchor.id },
          select: { id: true, amount: true },
        });
        if (!invoice) throw err;
      }
    }

    const now = new Date();
    const claimed = await tx.billingRun.updateMany({
      where: {
        id: { in: runs.map((r) => r.id) },
        tenantId: scope.tenantId,
        space: scope.space,
        status: "FINALIZED",
        invoiceId: null,
      },
      data: {
        status: "INVOICED",
        invoiceId: invoice.id,
        invoicedAt: now,
        invoicedById: actor.id,
      },
    });
    if (claimed.count !== runs.length) {
      throw new ConflictError("Os fechamentos mudaram — atualize a tela.");
    }
    return { runs, invoiceId: invoice.id, created: true };
  }, TX_OPTIONS);

  if (outcome.created) {
    for (const r of outcome.runs) {
      await audit(scope, actor, "BILLING_RUN_INVOICED", r.id, [
        { field: "status", from: "FINALIZED", to: "INVOICED" },
        { field: "invoiceId", from: null, to: outcome.invoiceId },
      ]);
    }
  }
  const fresh = await Promise.all(
    outcome.runs.map((r) => loadRun(prisma, scope, r.id)),
  );
  return {
    invoiceId: outcome.invoiceId,
    runs: fresh.map((r) => runToDTO(r)),
    created: outcome.created,
  };
}

/** Um fechamento = uma fatura (caso comum); delega ao caso geral. */
export async function invoiceBillingRun(
  scope: HourlyBillingScope,
  id: string,
  actor: BillingActor,
  input: { dueDate: string },
): Promise<BillingRunDTO> {
  const result = await invoiceBillingRuns(scope, [id], actor, input);
  return result.runs[0];
}

function invoiceDescription(runs: RunWithClient[]): string {
  const br = (iso: string) =>
    `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
  const periods = runs
    .map((r) => `${br(r.periodStartDate)} a ${br(r.periodEndDate)}`)
    .join("; ");
  return `Horas ${periods} — ${runs[0].client.companyName}`.slice(0, 200);
}

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------

export interface BillingRunListFilters {
  clientId?: string;
  status?: BillingRunStatus;
}

export async function listBillingRuns(
  scope: HourlyBillingScope,
  filters: BillingRunListFilters = {},
): Promise<BillingRunDTO[]> {
  const rows = await prisma.billingRun.findMany({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      ...(filters.clientId ? { clientId: filters.clientId } : {}),
      ...(filters.status ? { status: filters.status } : {}),
    },
    orderBy: [{ periodStart: "desc" }, { createdAt: "desc" }],
    take: 200,
    include: {
      client: { select: { companyName: true } },
      _count: { select: { lines: true } },
    },
  });
  return rows.map((r) => runToDTO(r));
}

export async function getBillingRun(
  scope: HourlyBillingScope,
  id: string,
): Promise<BillingRunDetailDTO> {
  const run = await loadRun(prisma, scope, id);
  const lines = await prisma.billingLine.findMany({
    where: { billingRunId: run.id },
    orderBy: [{ sourceOccurredAt: "asc" }, { id: "asc" }],
  });
  const names = await userNames(
    prisma,
    lines.map((l) => l.performedById),
  );
  return {
    ...runToDTO(run, lines.length),
    lines: lines.map((l) => lineRowToDTO(l, names)),
  };
}

// ---------------------------------------------------------------------------
// Rascunho mensal automático
// ---------------------------------------------------------------------------

export async function getMonthlyDraftSetting(
  scope: Pick<HourlyBillingScope, "tenantId" | "space">,
): Promise<boolean> {
  const row = await prisma.pricingSettings.findUnique({
    where: { tenantId_space: { tenantId: scope.tenantId, space: scope.space } },
    select: { hourlyBillingMonthlyDraft: true },
  });
  return row?.hourlyBillingMonthlyDraft ?? false;
}

/** Com o rascunho ligado, o cron também finaliza e lança a conta a receber? */
export async function getMonthlyAutoInvoiceSetting(
  scope: Pick<HourlyBillingScope, "tenantId" | "space">,
): Promise<boolean> {
  const row = await prisma.pricingSettings.findUnique({
    where: { tenantId_space: { tenantId: scope.tenantId, space: scope.space } },
    select: {
      hourlyBillingMonthlyDraft: true,
      hourlyBillingMonthlyAutoInvoice: true,
    },
  });
  return Boolean(
    row?.hourlyBillingMonthlyDraft && row.hourlyBillingMonthlyAutoInvoice,
  );
}

/**
 * Grava o modo do fechamento mensal. As duas opções andam juntas: lançar
 * sozinho liga o rascunho, e desligar o rascunho desliga o lançamento — nunca
 * sobra "lançar" ligado e invisível atrás de um rascunho desligado.
 */
export async function setMonthlyCloseSetting(
  scope: HourlyBillingScope,
  actor: BillingActor,
  input: { draft?: boolean; autoInvoice?: boolean },
): Promise<{ draft: boolean; autoInvoice: boolean }> {
  if (getSpace(scope.space).clientScope === "NONE") {
    throw new BadRequestError("Este espaço não tem clientes para fechar.");
  }
  // Garante a linha com os defaults da Precificação antes de gravar.
  await getPricingSettings(scope.space, scope.tenantId);
  const row = await prisma.pricingSettings.findUniqueOrThrow({
    where: { tenantId_space: { tenantId: scope.tenantId, space: scope.space } },
    select: {
      hourlyBillingMonthlyDraft: true,
      hourlyBillingMonthlyAutoInvoice: true,
    },
  });
  let draft = input.draft ?? row.hourlyBillingMonthlyDraft;
  let autoInvoice = input.autoInvoice ?? row.hourlyBillingMonthlyAutoInvoice;
  if (input.autoInvoice === true) draft = true;
  if (!draft) autoInvoice = false;

  await prisma.pricingSettings.update({
    where: { tenantId_space: { tenantId: scope.tenantId, space: scope.space } },
    data: {
      hourlyBillingMonthlyDraft: draft,
      hourlyBillingMonthlyAutoInvoice: autoInvoice,
    },
  });
  const changes = [
    {
      field: "hourlyBillingMonthlyDraft",
      from: row.hourlyBillingMonthlyDraft,
      to: draft,
    },
    {
      field: "hourlyBillingMonthlyAutoInvoice",
      from: row.hourlyBillingMonthlyAutoInvoice,
      to: autoInvoice,
    },
  ].filter((c) => c.from !== c.to);
  if (changes.length) {
    await recordActivity({
      tenantId: scope.tenantId,
      userId: actor.id,
      actorName: actor.name ?? null,
      space: scope.space,
      type: "SETTINGS_CHANGED",
      module: "financeiro",
      entity: "PricingSettings",
      changes,
    });
  }
  return { draft, autoInvoice };
}

// ---------------------------------------------------------------------------
// Valores padrão por hora (Hora de Projeto × Hora de Chamado)
// ---------------------------------------------------------------------------

export interface DefaultHourlyRates {
  projectHourlyRateCents: number | null;
  ticketHourlyRateCents: number | null;
}

export async function getDefaultHourlyRates(
  scope: Pick<HourlyBillingScope, "tenantId" | "space">,
): Promise<DefaultHourlyRates> {
  const row = await prisma.pricingSettings.findUnique({
    where: { tenantId_space: { tenantId: scope.tenantId, space: scope.space } },
    select: { projectHourlyRateCents: true, ticketHourlyRateCents: true },
  });
  return {
    projectHourlyRateCents: row?.projectHourlyRateCents ?? null,
    ticketHourlyRateCents: row?.ticketHourlyRateCents ?? null,
  };
}

/**
 * Grava só os campos presentes (`undefined` = não mexe; `null` = limpa).
 * Vale para registros NOVOS: chamado triado guarda snapshot e linha de
 * fechamento guarda a taxa — nada daqui reprecifica o que já foi gravado.
 */
export async function setDefaultHourlyRates(
  scope: Pick<HourlyBillingScope, "tenantId" | "space">,
  actor: BillingActor,
  input: Partial<DefaultHourlyRates>,
): Promise<DefaultHourlyRates> {
  await getPricingSettings(scope.space, scope.tenantId);
  const before = await getDefaultHourlyRates(scope);
  const data: Partial<DefaultHourlyRates> = {};
  if (input.projectHourlyRateCents !== undefined) {
    data.projectHourlyRateCents = input.projectHourlyRateCents;
  }
  if (input.ticketHourlyRateCents !== undefined) {
    data.ticketHourlyRateCents = input.ticketHourlyRateCents;
  }
  const changes = (Object.keys(data) as Array<keyof DefaultHourlyRates>)
    .filter((field) => data[field] !== before[field])
    .map((field) => ({ field, from: before[field], to: data[field] ?? null }));
  if (!changes.length) return before;

  const saved = await prisma.pricingSettings.update({
    where: { tenantId_space: { tenantId: scope.tenantId, space: scope.space } },
    data: { ...data, updatedById: actor.id },
    select: { projectHourlyRateCents: true, ticketHourlyRateCents: true },
  });
  await recordActivity({
    tenantId: scope.tenantId,
    userId: actor.id,
    actorName: actor.name ?? null,
    space: scope.space,
    type: "SETTINGS_CHANGED",
    module: "financeiro",
    entity: "PricingSettings",
    changes,
  });
  return saved;
}

export interface MonthlyDraftResult {
  space: string;
  skipped: "disabled" | "no-clients" | null;
  periodStartDate: string | null;
  periodEndDate: string | null;
  created: number;
  existing: number;
  failed: number;
  /** Lançamento automático: fechamentos finalizados e com conta a receber. */
  finalized: number;
  invoiced: number;
  /** Criados nesta execução que pararam antes do lançamento (ver log). */
  pending: number;
}

const SYSTEM_ACTOR: BillingActor = { id: null, name: "Sistema" };

/**
 * Cria, no máximo, UM fechamento automático por Client para o mês local
 * anterior. Com só o rascunho ligado, para em DRAFT e finalizar/cobrar seguem
 * humanos. Com o lançamento automático ligado, o fechamento CRIADO NESTA
 * execução também é finalizado e vira conta a receber (Invoice PENDING, sem
 * e-mail, vencendo em `MONTHLY_INVOICE_DUE_DAYS`). Nada que já existia é
 * empurrado adiante: um rascunho que alguém está revisando não é finalizado
 * por baixo dele.
 *
 * Um fechamento automático cancelado não é recriado pelo cron (quem cancelou
 * decidiu); o fechamento manual continua disponível.
 */
export async function generateMonthlyDrafts(params: {
  tenantId: string;
  space: string;
  now?: Date;
}): Promise<MonthlyDraftResult> {
  const base: MonthlyDraftResult = {
    space: params.space,
    skipped: null,
    periodStartDate: null,
    periodEndDate: null,
    created: 0,
    existing: 0,
    failed: 0,
    finalized: 0,
    invoiced: 0,
    pending: 0,
  };
  if (getSpace(params.space).clientScope === "NONE") {
    return { ...base, skipped: "no-clients" };
  }
  if (!(await getMonthlyDraftSetting(params))) {
    return { ...base, skipped: "disabled" };
  }
  const autoInvoice = await getMonthlyAutoInvoiceSetting(params);
  const now = params.now ?? new Date();
  const timezone = await companyTimezone();
  const period = previousMonthPeriod(now, timezone);
  const dueDate = localDateAfter(now, timezone, MONTHLY_INVOICE_DUE_DAYS);
  const result = {
    ...base,
    periodStartDate: period.periodStartDate,
    periodEndDate: period.periodEndDate,
  };
  const scope: HourlyBillingScope = {
    tenantId: params.tenantId,
    space: params.space,
    canSeeCost: false,
  };

  // Uma coleta do espaço inteiro para descobrir QUEM tem algo a cobrar;
  // a criação refaz a coleta do Client sob a trava.
  const filters = {
    tenantId: params.tenantId,
    space: params.space,
    periodStart: period.periodStart,
    periodEnd: period.periodEnd,
  };
  const [timeItems, feeItems] = await Promise.all([
    collectTimeItems(prisma, filters),
    collectFeeItems(prisma, filters),
  ]);
  const candidates = new Set<string>();
  for (const item of timeItems) {
    if (
      item.clientId &&
      !item.claimedRunId &&
      item.priced.status === "BILLABLE"
    ) {
      candidates.add(item.clientId);
    }
  }
  for (const fee of feeItems) {
    if (fee.clientId && !fee.claimedRunId) candidates.add(fee.clientId);
  }

  for (const clientId of candidates) {
    let run: BillingRunDTO | null;
    try {
      run = await createBillingRun(
        scope,
        {
          clientId,
          startDate: period.periodStartDate,
          endDate: period.periodEndDate,
        },
        SYSTEM_ACTOR,
        {
          origin: "MONTHLY_AUTO",
          skipIfMonthlyExists: true,
          requireBillable: true,
        },
      );
      if (run) result.created += 1;
      else result.existing += 1;
    } catch (error) {
      // Um Client com problema (removido, conflito) não impede os demais.
      result.failed += 1;
      await logWarn({
        scope: "faturamento-horas",
        action: "monthly-draft",
        message:
          "Falha ao gerar rascunho mensal de um cliente — os demais seguiram.",
        tenantId: params.tenantId,
        space: params.space,
        metadata: { clientId, periodStartDate: period.periodStartDate },
        error,
      });
      continue;
    }
    if (!run || !autoInvoice) continue;

    // Finalizar e lançar são etapas SEGUINTES: falhar aqui (cliente bloqueado
    // por inadimplência, fechamento cancelado no meio) deixa o fechamento
    // apurado como pendência à vista — "Rascunhos" ou "A faturar" nos cards —
    // em vez de desfazer o que foi coletado. As duas funções já são
    // idempotentes e registram a auditoria com o ator "Sistema".
    try {
      await finalizeBillingRun(scope, run.id, SYSTEM_ACTOR);
      result.finalized += 1;
      await invoiceBillingRun(scope, run.id, SYSTEM_ACTOR, { dueDate });
      result.invoiced += 1;
    } catch (error) {
      result.pending += 1;
      await logWarn({
        scope: "faturamento-horas",
        action: "monthly-auto-invoice",
        message:
          "Fechamento mensal criado, mas não foi finalizado/lançado — ficou pendente para revisão manual.",
        tenantId: params.tenantId,
        space: params.space,
        metadata: {
          clientId,
          billingRunId: run.id,
          periodStartDate: period.periodStartDate,
        },
        error,
      });
    }
  }
  return result;
}
