/**
 * Recorrência do cliente SaaS (PR 4C.1) — leitura e gravação.
 *
 * A série NÃO é uma entidade nova: é o `recurringGroupId` da 1ª cobrança do
 * ciclo de vida (evento `lifecycle.charge_created`), depois de paga, marcada
 * com `Invoice.recurrenceManagedBy = CUSTOMER_LIFECYCLE`. A 1ª fatura paga é a
 * semente e a âncora (`dueDate`); valor, vencimento, status e histórico dela
 * não mudam.
 *
 * Tudo roda DENTRO da transação de `reconcileDealLifecycle` (lock do Deal já
 * tomado), em todo reconcile — o cron horário do ciclo de vida é o relógio:
 *
 *  1. cria a série uma única vez (UPDATE condicional na 1ª fatura paga);
 *  2. gera SÓ a próxima fatura, quando o cliente está ACTIVE, não existe
 *     nenhuma PENDING na série e hoje já está a 7 dias do vencimento.
 *
 * Nunca acumula: períodos que ficaram para trás (suspensão, pagamento em
 * atraso) são pulados — ver `recorrencia.ts`. As séries com este dono ficam
 * fora do motor genérico do Financeiro (`generateRecurringInvoices`).
 *
 * Mercado Pago não muda: cada fatura é uma Invoice comum (link, webhook,
 * `settleInvoiceFromApprovedPayment`, `afterInvoiceSettled`).
 *
 * Erro aqui sobe para o savepoint do reconcile (a recorrência é secundária ao
 * ciclo: pagamento, suspensão e e-mail seguem) e é registrado.
 */

import { randomUUID } from "crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { recordCommercialEventTx } from "@backend/lib/comercial/eventos";
import { dateKeyInTimeZone } from "@backend/lib/shared/dates";
import { lifecycleRecurrenceEnabled } from "./recorrencia-flag";
import {
  cadenceForPricePeriod,
  dueKey,
  isInGenerationWindow,
  planNextOccurrence,
  recurringInvoiceDescription,
  type LifecycleRecurrenceCadence,
  type NextOccurrencePlan,
} from "./recorrencia";
import type { CustomerLifecycleState } from "./types";

type Db = PrismaClient | Prisma.TransactionClient;

/** Marco da 1ª cobrança do ciclo — a ÚNICA forma de achá-la (nunca por texto). */
const FIRST_CHARGE_EVENT = "lifecycle.charge_created";

const SEED_SELECT = {
  id: true,
  tenantId: true,
  space: true,
  clientId: true,
  type: true,
  status: true,
  amount: true,
  dueDate: true,
  paidAt: true,
  description: true,
  category: true,
  recurringGroupId: true,
  recurrenceManagedBy: true,
  recurrenceCadence: true,
} as const;

export type LifecycleSeed = Prisma.InvoiceGetPayload<{
  select: typeof SEED_SELECT;
}>;

export interface LifecycleSeriesScope {
  tenantId: string;
  space: string;
  dealId: string;
  clientId: string;
}

/** Marcador (um por série) de que o cliente foi cancelado e a série encerrou. */
export const SERIES_CANCELLED_EVENT = "lifecycle.recurrence_cancelled";

/**
 * A série já foi encerrada pelo cancelamento do cliente (PR 4C.2)? Enquanto
 * não houver regra explícita de reativação, uma série encerrada não gera mais
 * nada — mesmo que o estado volte a ACTIVE.
 */
export async function isSeriesEnded(
  db: Db,
  seed: { id: string; tenantId: string; space: string },
): Promise<boolean> {
  const marker = await db.commercialFlowEvent.findFirst({
    where: {
      tenantId: seed.tenantId,
      space: seed.space,
      type: SERIES_CANCELLED_EVENT,
      invoiceId: seed.id,
    },
    select: { id: true },
  });
  return marker !== null;
}

/**
 * A 1ª cobrança do ciclo do negócio: a fatura apontada por
 * `lifecycle.charge_created`, conferida contra tenant, espaço e cliente. Uma
 * fatura de outro cliente/espaço com o mesmo id nunca é aceita.
 */
export async function findLifecycleFirstCharge(
  db: Db,
  scope: LifecycleSeriesScope,
): Promise<LifecycleSeed | null> {
  const event = await db.commercialFlowEvent.findFirst({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      dealId: scope.dealId,
      type: FIRST_CHARGE_EVENT,
      invoiceId: { not: null },
    },
    orderBy: { createdAt: "asc" },
    select: { invoiceId: true },
  });
  if (!event?.invoiceId) return null;
  return db.invoice.findFirst({
    where: {
      id: event.invoiceId,
      tenantId: scope.tenantId,
      space: scope.space,
      clientId: scope.clientId,
      type: "RECEIVABLE",
      deletedAt: null,
    },
    select: SEED_SELECT,
  });
}

/** Cadência congelada na série; `null` se a linha não é uma série gerida. */
export function frozenCadence(
  seed: Pick<LifecycleSeed, "recurrenceCadence">,
): LifecycleRecurrenceCadence | null {
  return seed.recurrenceCadence === "YEARLY"
    ? "YEARLY"
    : seed.recurrenceCadence === "MONTHLY"
      ? "MONTHLY"
      : null;
}

export type SeriesOutcome =
  | { kind: "created"; seed: LifecycleSeed }
  | { kind: "existing"; seed: LifecycleSeed }
  | {
      kind: "skipped";
      reason:
        | "no_first_charge"
        | "first_charge_unpaid"
        | "one_time"
        | "other_series";
    };

/**
 * Cria a série UMA vez. O `updateMany` só grava se a 1ª fatura ainda está PAID,
 * viva e sem série nem dono: duas reconciliações simultâneas, replay de webhook
 * ou `afterInvoiceSettled` repetido terminam com UMA série.
 */
export async function ensureLifecycleSeries(
  tx: Prisma.TransactionClient,
  scope: LifecycleSeriesScope & {
    pricePeriod: Parameters<typeof cadenceForPricePeriod>[0];
  },
): Promise<SeriesOutcome> {
  const first = await findLifecycleFirstCharge(tx, scope);
  if (!first) return { kind: "skipped", reason: "no_first_charge" };

  if (first.recurringGroupId) {
    return first.recurrenceManagedBy === "CUSTOMER_LIFECYCLE" &&
      frozenCadence(first)
      ? { kind: "existing", seed: first }
      : { kind: "skipped", reason: "other_series" };
  }
  if (first.status !== "PAID") {
    return { kind: "skipped", reason: "first_charge_unpaid" };
  }
  const cadence = cadenceForPricePeriod(scope.pricePeriod);
  if (!cadence) return { kind: "skipped", reason: "one_time" };

  const claim = await tx.invoice.updateMany({
    where: {
      id: first.id,
      tenantId: scope.tenantId,
      space: scope.space,
      clientId: scope.clientId,
      status: "PAID",
      deletedAt: null,
      recurringGroupId: null,
      recurrenceManagedBy: null,
    },
    // Só identidade da série: valor, vencimento, pagamento e status ficam.
    data: {
      recurringGroupId: randomUUID(),
      recurrenceManagedBy: "CUSTOMER_LIFECYCLE",
      recurrenceCadence: cadence,
      recurring: true,
      recurringSpawned: false,
    },
  });

  const seed = await tx.invoice.findFirst({
    where: { id: first.id, tenantId: scope.tenantId, space: scope.space },
    select: SEED_SELECT,
  });
  if (
    !seed?.recurringGroupId ||
    seed.recurrenceManagedBy !== "CUSTOMER_LIFECYCLE"
  ) {
    return { kind: "skipped", reason: "other_series" };
  }
  if (claim.count === 1) {
    await recordCommercialEventTx(tx, {
      tenantId: scope.tenantId,
      space: scope.space,
      type: "lifecycle.recurrence_series_created",
      message: `Recorrência ${cadence === "YEARLY" ? "anual" : "mensal"} criada a partir da 1ª cobrança paga.`,
      dealId: scope.dealId,
      invoiceId: seed.id,
      metadata: { cadence, anchor: dueKey(seed.dueDate) },
    });
    return { kind: "created", seed };
  }
  return { kind: "existing", seed };
}

export type NextInvoiceOutcome =
  | { kind: "created"; invoiceId: string; plan: NextOccurrencePlan }
  | {
      kind: "none";
      reason:
        | "pending_exists"
        | "outside_window"
        | "tail_already_spawned"
        | "series_ended"
        | "no_series";
      plan?: NextOccurrencePlan;
    };

/** Fatura mais recente da série e se há alguma PENDING (qualquer vencimento). */
async function seriesState(
  db: Db,
  seed: Pick<LifecycleSeed, "tenantId" | "space" | "recurringGroupId">,
) {
  const rows = await db.invoice.findMany({
    where: {
      tenantId: seed.tenantId,
      space: seed.space,
      recurringGroupId: seed.recurringGroupId,
      deletedAt: null,
    },
    orderBy: [{ dueDate: "desc" }, { createdAt: "desc" }],
    select: {
      id: true,
      status: true,
      dueDate: true,
      amount: true,
      recurringSpawned: true,
    },
  });
  return {
    tail: rows[0] ?? null,
    hasPending: rows.some((row) => row.status === "PENDING"),
  };
}

/**
 * O que a série geraria HOJE — SOMENTE LEITURA (a prévia usa isto também).
 */
export async function planSeriesNext(
  db: Db,
  seed: LifecycleSeed,
  todayKey: string,
): Promise<
  | { kind: "ready"; plan: NextOccurrencePlan; inWindow: boolean }
  | {
      kind: "blocked";
      reason: "pending_exists" | "no_series" | "series_ended";
    }
> {
  const cadence = frozenCadence(seed);
  if (!seed.recurringGroupId || !cadence) {
    return { kind: "blocked", reason: "no_series" };
  }
  if (await isSeriesEnded(db, seed)) {
    return { kind: "blocked", reason: "series_ended" };
  }
  const { tail, hasPending } = await seriesState(db, seed);
  if (!tail) return { kind: "blocked", reason: "no_series" };
  if (hasPending) return { kind: "blocked", reason: "pending_exists" };
  const plan = planNextOccurrence({
    anchor: seed.dueDate,
    cadence,
    latestDueDate: tail.dueDate,
    todayKey,
  });
  return {
    kind: "ready",
    plan,
    inWindow: isInGenerationWindow(plan, todayKey),
  };
}

/**
 * Gera a PRÓXIMA fatura da série, se for a hora. O claim em `recurringSpawned`
 * (mesmo idioma de `spawnNextOccurrence` do Financeiro) e o índice único
 * parcial por vencimento garantem: uma competência, uma fatura.
 */
export async function generateNextLifecycleInvoice(
  tx: Prisma.TransactionClient,
  input: {
    seed: LifecycleSeed;
    dealId: string;
    todayKey: string;
  },
): Promise<NextInvoiceOutcome> {
  const { seed, dealId, todayKey } = input;
  const cadence = frozenCadence(seed);
  if (!seed.recurringGroupId || !cadence) {
    return { kind: "none", reason: "no_series" };
  }
  if (await isSeriesEnded(tx, seed)) {
    return { kind: "none", reason: "series_ended" };
  }
  const { tail, hasPending } = await seriesState(tx, seed);
  if (!tail) return { kind: "none", reason: "no_series" };
  if (hasPending) return { kind: "none", reason: "pending_exists" };

  const plan = planNextOccurrence({
    anchor: seed.dueDate,
    cadence,
    latestDueDate: tail.dueDate,
    todayKey,
  });
  if (!isInGenerationWindow(plan, todayKey)) {
    return { kind: "none", reason: "outside_window", plan };
  }

  const claim = await tx.invoice.updateMany({
    where: {
      id: tail.id,
      tenantId: seed.tenantId,
      space: seed.space,
      recurringGroupId: seed.recurringGroupId,
      recurrenceManagedBy: "CUSTOMER_LIFECYCLE",
      recurringSpawned: false,
      deletedAt: null,
    },
    data: { recurringSpawned: true },
  });
  if (claim.count !== 1) {
    return { kind: "none", reason: "tail_already_spawned", plan };
  }

  const created = await tx.invoice.create({
    data: {
      tenantId: seed.tenantId,
      space: seed.space,
      clientId: seed.clientId,
      type: "RECEIVABLE",
      description: recurringInvoiceDescription(
        seed.description,
        cadence,
        plan.dueDate,
      ),
      // Preço = o da fatura anterior da série (nunca o catálogo nem o Deal).
      amount: tail.amount,
      dueDate: plan.dueDate,
      status: "PENDING",
      recurring: true,
      recurringSpawned: false,
      recurrenceCadence: cadence,
      recurringGroupId: seed.recurringGroupId,
      recurrenceManagedBy: "CUSTOMER_LIFECYCLE",
      category: seed.category,
      lineType: "RECURRING_FEE",
      notes: `Ciclo de vida: recorrência (negócio ${dealId}).`,
    },
    select: { id: true },
  });

  await recordCommercialEventTx(tx, {
    tenantId: seed.tenantId,
    space: seed.space,
    type: "lifecycle.recurrence_invoice_created",
    message: `Próxima cobrança da recorrência gerada (vence ${dueKey(plan.dueDate)}).`,
    dealId,
    invoiceId: created.id,
    metadata: {
      dueDate: dueKey(plan.dueDate),
      nominalDueDate: dueKey(plan.nominalDueDate),
      shifted: plan.shifted,
      periodIndex: plan.index,
    },
  });
  return { kind: "created", invoiceId: created.id, plan };
}

export interface RecurrenceSyncOutcome {
  kind: "disabled" | "inactive" | "ran";
  series: SeriesOutcome["kind"] | null;
  invoice: NextInvoiceOutcome["kind"] | null;
  /**
   * A fatura mais recente já tinha gerado a seguinte, mas a seguinte não
   * existe mais (excluída fora do fluxo protegido): a série não anda sozinha.
   * Nunca é reparada às escuras — o reconcile registra e o diagnóstico mostra.
   */
  inconsistent: boolean;
}

/**
 * Ponto único chamado pelo reconcile. Desligada pela trava, nada é lido nem
 * gravado. Só gera para cliente ACTIVE e sem bloqueio de cobrança: carência,
 * somente leitura, suspensão e cancelamento não geram — e como nada é gerado,
 * nada se acumula.
 */
export async function syncLifecycleRecurrence(
  tx: Prisma.TransactionClient,
  input: LifecycleSeriesScope & {
    lifecycleState: CustomerLifecycleState | null;
    billingBlocked: boolean;
    pricePeriod: Parameters<typeof cadenceForPricePeriod>[0];
    now: Date;
    timeZone: string;
  },
): Promise<RecurrenceSyncOutcome> {
  if (!lifecycleRecurrenceEnabled()) {
    return {
      kind: "disabled",
      series: null,
      invoice: null,
      inconsistent: false,
    };
  }
  if (input.lifecycleState !== "ACTIVE" || input.billingBlocked) {
    return {
      kind: "inactive",
      series: null,
      invoice: null,
      inconsistent: false,
    };
  }

  const series = await ensureLifecycleSeries(tx, input);
  if (series.kind === "skipped") {
    return {
      kind: "ran",
      series: series.kind,
      invoice: null,
      inconsistent: false,
    };
  }
  const next = await generateNextLifecycleInvoice(tx, {
    seed: series.seed,
    dealId: input.dealId,
    todayKey: dateKeyInTimeZone(input.now, input.timeZone),
  });
  return {
    kind: "ran",
    series: series.kind,
    invoice: next.kind,
    inconsistent:
      next.kind === "none" && next.reason === "tail_already_spawned",
  };
}
