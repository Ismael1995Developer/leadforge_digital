/**
 * Ponte da fila LEGADA do Bolten (`BoltenProjectAction`) com o vocabulário do
 * Provider Framework (5B.1). Só tradução e leitura; quem grava a cópia é
 * `bolten-copia.ts`.
 *
 *  - DEACTIVATE_PROJECT → SUSPEND; REACTIVATE_PROJECT → REACTIVATE;
 *  - PROJECT_CHANGED → BINDING_CHANGED (os outros motivos têm o mesmo nome);
 *  - `externalProjectId` → `externalRef`; a `sequence` é a MESMA nas duas filas
 *    (é ela que deduplica a união e forma o `dedupKey` BOLTEN:<cliente>:<seq>).
 */

import type {
  BoltenProjectActionCancelReason,
  BoltenProjectActionType,
  Prisma,
  PrismaClient,
  ProviderOperationCancelReason,
  ProviderOperationKind,
} from "@prisma/client";

type Db = PrismaClient | Prisma.TransactionClient;

export const BOLTEN_PLATFORM = "BOLTEN" as const;

export function boltenKindToProvider(
  action: BoltenProjectActionType,
): Extract<ProviderOperationKind, "SUSPEND" | "REACTIVATE"> {
  return action === "DEACTIVATE_PROJECT" ? "SUSPEND" : "REACTIVATE";
}

export function boltenCancelReasonToProvider(
  reason: BoltenProjectActionCancelReason | null,
): ProviderOperationCancelReason | null {
  if (reason === null) return null;
  return reason === "PROJECT_CHANGED" ? "BINDING_CHANGED" : reason;
}

/** Chave de deduplicação da operação copiada (formato do planner genérico). */
export function boltenDedupKey(clientId: string, sequence: number): string {
  return `${BOLTEN_PLATFORM}:${clientId}:${sequence}`;
}

export interface KeyedAppliedOperation {
  clientId: string;
  sequence: number;
  externalRef: string;
  kind: ProviderOperationKind;
  appliedAt: Date;
}

/** Pendentes e última ação aplicada da fila legada (resumo de providers). */
export async function boltenLegacySummary(
  db: Db,
  scope: { tenantId: string; space: string },
): Promise<{
  pending: number;
  lastApplied: { kind: ProviderOperationKind; appliedAt: Date } | null;
}> {
  const [pending, last] = await Promise.all([
    db.boltenProjectAction.count({ where: { ...scope, status: "PENDING" } }),
    db.boltenProjectAction.findFirst({
      where: { ...scope, status: "APPLIED", appliedAt: { not: null } },
      orderBy: { appliedAt: "desc" },
      select: { action: true, appliedAt: true },
    }),
  ]);
  return {
    pending,
    lastApplied:
      last?.appliedAt != null
        ? { kind: boltenKindToProvider(last.action), appliedAt: last.appliedAt }
        : null,
  };
}

/** Ações APLICADAS da fila legada de um cliente, no formato genérico. */
export async function boltenLegacyAppliedOperations(
  db: Db,
  scope: { tenantId: string; space: string; clientId: string },
): Promise<KeyedAppliedOperation[]> {
  const rows = await db.boltenProjectAction.findMany({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      clientId: scope.clientId,
      status: "APPLIED",
      appliedAt: { not: null },
    },
    orderBy: [{ appliedAt: "asc" }, { sequence: "asc" }],
    select: {
      clientId: true,
      sequence: true,
      externalProjectId: true,
      action: true,
      appliedAt: true,
    },
  });
  return rows.map((row) => ({
    clientId: row.clientId,
    sequence: row.sequence,
    externalRef: row.externalProjectId,
    kind: boltenKindToProvider(row.action),
    appliedAt: row.appliedAt as Date,
  }));
}
