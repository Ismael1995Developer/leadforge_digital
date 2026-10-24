/**
 * Diagnóstico das séries de recorrência do ciclo de vida (PR 4C.2) —
 * ESTRITAMENTE SOMENTE LEITURA.
 *
 * Detecta séries que não vão andar sozinhas ou que contradizem o cliente. NÃO
 * repara nada: o único reparo "óbvio" (reabrir `recurringSpawned` da fatura
 * cuja sucessora sumiu) reescreveria histórico financeiro por uma máquina, e
 * o caminho que o produziria — excluir uma fatura da série — já está
 * bloqueado (`assertLifecycleSeriesRemovable`). O que aparece aqui é para um
 * admin decidir.
 *
 * `diagnoseSeries` é pura (testável sem banco); `diagnoseLifecycleRecurrence`
 * só lê.
 */

import { prisma } from "@backend/lib/prisma";
import { dueKey } from "./recorrencia";

export type SeriesIssueCode =
  /** A mais recente já "gerou a próxima", mas a seguinte não existe (viva). */
  | "TAIL_SPAWNED_WITHOUT_SUCCESSOR"
  /** Mais de uma PENDING na mesma série. */
  | "MULTIPLE_PENDING"
  /** Duas faturas vivas e não canceladas na mesma competência (vencimento). */
  | "DUPLICATE_DUE_DATE"
  /** Marcada como gerida, mas sem série (grupo) ou sem cadência. */
  | "INCOMPLETE_IDENTITY"
  /** Cliente cancelado/excluído com cobrança futura ainda PENDING. */
  | "CANCELLED_CLIENT_WITH_FUTURE_PENDING"
  /** A série tem fatura de outro tenant ou espaço. */
  | "SCOPE_MISMATCH"
  /** A série tem faturas de mais de um cliente. */
  | "CLIENT_MISMATCH";

export interface SeriesIssue {
  code: SeriesIssueCode;
  recurringGroupId: string | null;
  clientId: string | null;
  invoiceIds: string[];
  message: string;
}

export interface SeriesRowFacts {
  id: string;
  tenantId: string;
  space: string;
  clientId: string | null;
  status: "PENDING" | "PAID" | "CANCELLED";
  dueDate: Date;
  recurringSpawned: boolean;
  recurringGroupId: string | null;
  recurrenceCadence: string | null;
  deleted: boolean;
}

/** Diagnóstico de UMA série. `rows` inclui as excluídas (para explicar). */
export function diagnoseSeries(input: {
  rows: readonly SeriesRowFacts[];
  scope: { tenantId: string; space: string };
  clientCancelled: boolean;
  todayKey: string;
}): SeriesIssue[] {
  const { rows, scope, clientCancelled, todayKey } = input;
  const issues: SeriesIssue[] = [];
  const groupId = rows[0]?.recurringGroupId ?? null;
  const clientId = rows.find((r) => r.clientId)?.clientId ?? null;
  const push = (
    code: SeriesIssueCode,
    invoices: readonly SeriesRowFacts[],
    message: string,
  ) =>
    issues.push({
      code,
      recurringGroupId: groupId,
      clientId,
      invoiceIds: invoices.map((r) => r.id),
      message,
    });

  const alive = rows.filter((r) => !r.deleted);
  const sorted = [...alive].sort(
    (a, b) => b.dueDate.getTime() - a.dueDate.getTime(),
  );

  if (
    rows.some((r) => r.tenantId !== scope.tenantId || r.space !== scope.space)
  ) {
    push(
      "SCOPE_MISMATCH",
      rows.filter(
        (r) => r.tenantId !== scope.tenantId || r.space !== scope.space,
      ),
      "A série tem fatura de outro tenant ou espaço — não deve acontecer.",
    );
  }
  const clients = new Set(alive.map((r) => r.clientId).filter(Boolean));
  if (clients.size > 1) {
    push(
      "CLIENT_MISMATCH",
      alive,
      "A série tem faturas de mais de um cliente — não deve acontecer.",
    );
  }
  if (alive.some((r) => !r.recurrenceCadence)) {
    push(
      "INCOMPLETE_IDENTITY",
      alive.filter((r) => !r.recurrenceCadence),
      "Fatura gerida pelo ciclo de vida sem periodicidade congelada.",
    );
  }

  const pending = alive.filter((r) => r.status === "PENDING");
  if (pending.length > 1) {
    push(
      "MULTIPLE_PENDING",
      pending,
      "Mais de uma cobrança pendente na mesma série — a próxima só é gerada com nenhuma pendente.",
    );
  }

  const byDue = new Map<string, SeriesRowFacts[]>();
  for (const row of alive.filter((r) => r.status !== "CANCELLED")) {
    const key = dueKey(row.dueDate);
    byDue.set(key, [...(byDue.get(key) ?? []), row]);
  }
  for (const group of byDue.values()) {
    if (group.length > 1) {
      push(
        "DUPLICATE_DUE_DATE",
        group,
        "Duas cobranças vivas na mesma competência da série.",
      );
    }
  }

  const tail = sorted[0];
  if (tail && tail.recurringSpawned) {
    push(
      "TAIL_SPAWNED_WITHOUT_SUCCESSOR",
      [tail],
      "A cobrança mais recente consta como 'já gerou a próxima', mas a seguinte não existe: a série não anda sozinha. Requer decisão de um admin.",
    );
  }

  if (clientCancelled) {
    const future = pending.filter((r) => dueKey(r.dueDate) >= todayKey);
    if (future.length > 0) {
      push(
        "CANCELLED_CLIENT_WITH_FUTURE_PENDING",
        future,
        "Cliente cancelado com cobrança futura ainda pendente — o próximo ciclo de vida a cancela.",
      );
    }
  }
  return issues;
}

export interface RecurrenceDiagnosis {
  evaluatedAt: string;
  seriesChecked: number;
  invoicesChecked: number;
  healthy: number;
  issues: SeriesIssue[];
  /** A varredura foi cortada pelo limite defensivo. */
  truncated: boolean;
}

const MAX_INVOICES = 5000;

export async function diagnoseLifecycleRecurrence(
  scope: { tenantId: string; space: string },
  options: { now?: Date; todayKey?: string } = {},
): Promise<RecurrenceDiagnosis> {
  const now = options.now ?? new Date();
  const todayKey = options.todayKey ?? now.toISOString().slice(0, 10);

  const managed = await prisma.invoice.findMany({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      recurrenceManagedBy: "CUSTOMER_LIFECYCLE",
    },
    select: {
      id: true,
      tenantId: true,
      space: true,
      clientId: true,
      status: true,
      dueDate: true,
      recurringSpawned: true,
      recurringGroupId: true,
      recurrenceCadence: true,
      deletedAt: true,
    },
    orderBy: { dueDate: "asc" },
    take: MAX_INVOICES + 1,
  });
  const truncated = managed.length > MAX_INVOICES;
  const inScope = truncated ? managed.slice(0, MAX_INVOICES) : managed;

  const groupIds = [
    ...new Set(inScope.map((r) => r.recurringGroupId).filter(Boolean)),
  ] as string[];
  // Faturas da MESMA série fora deste tenant/espaço: o que um recorte por
  // escopo nunca enxergaria sozinho.
  const foreign = groupIds.length
    ? await prisma.invoice.findMany({
        where: {
          recurringGroupId: { in: groupIds },
          NOT: { tenantId: scope.tenantId, space: scope.space },
        },
        select: {
          id: true,
          tenantId: true,
          space: true,
          clientId: true,
          status: true,
          dueDate: true,
          recurringSpawned: true,
          recurringGroupId: true,
          recurrenceCadence: true,
          deletedAt: true,
        },
      })
    : [];

  const clientIds = [
    ...new Set(inScope.map((r) => r.clientId).filter(Boolean)),
  ] as string[];
  const clients = clientIds.length
    ? await prisma.client.findMany({
        where: {
          id: { in: clientIds },
          tenantId: scope.tenantId,
          space: scope.space,
        },
        select: { id: true, status: true, deletedAt: true },
      })
    : [];
  const cancelledClient = new Set(
    clients
      .filter((c) => c.status === "CANCELLED" || c.deletedAt !== null)
      .map((c) => c.id),
  );

  const toFacts = (r: (typeof inScope)[number]): SeriesRowFacts => ({
    id: r.id,
    tenantId: r.tenantId,
    space: r.space,
    clientId: r.clientId,
    status: r.status,
    dueDate: r.dueDate,
    recurringSpawned: r.recurringSpawned,
    recurringGroupId: r.recurringGroupId,
    recurrenceCadence: r.recurrenceCadence,
    deleted: r.deletedAt !== null,
  });

  const issues: SeriesIssue[] = [];
  const grouped = new Map<string, SeriesRowFacts[]>();
  for (const row of inScope) {
    if (!row.recurringGroupId) {
      issues.push({
        code: "INCOMPLETE_IDENTITY",
        recurringGroupId: null,
        clientId: row.clientId,
        invoiceIds: [row.id],
        message:
          "Fatura gerida pelo ciclo de vida sem série (recurringGroupId).",
      });
      continue;
    }
    grouped.set(row.recurringGroupId, [
      ...(grouped.get(row.recurringGroupId) ?? []),
      toFacts(row),
    ]);
  }
  for (const row of foreign) {
    if (!row.recurringGroupId) continue;
    grouped.set(row.recurringGroupId, [
      ...(grouped.get(row.recurringGroupId) ?? []),
      toFacts(row),
    ]);
  }

  let healthy = 0;
  for (const rows of grouped.values()) {
    const clientId = rows.find((r) => r.clientId)?.clientId ?? null;
    const found = diagnoseSeries({
      rows,
      scope,
      clientCancelled: clientId ? cancelledClient.has(clientId) : false,
      todayKey,
    });
    if (found.length === 0) healthy += 1;
    issues.push(...found);
  }

  return {
    evaluatedAt: now.toISOString(),
    seriesChecked: grouped.size,
    invoicesChecked: inScope.length,
    healthy,
    issues,
    truncated,
  };
}
