/**
 * Quando a conta do cliente esteve DESLIGADA no provider (5B.2.1) — insumo do
 * custo por provider. SOMENTE LEITURA.
 *
 * Fonte: operações APLICADAS (`buildProviderOffPeriods`: SUSPEND/CANCEL abrem,
 * REACTIVATE/PROVISION fecham). Para provider com fila própria (Bolten) a
 * leitura é a UNIÃO da fila legada com a genérica, DEDUPLICADA por
 * cliente + `sequence` — a cópia (5B.1.1) repete a mesma sequence, então a
 * mesma ação nunca conta duas vezes, em nenhum modo (legacy, shadow,
 * framework) nem depois de um rollback.
 */

import type { IntegrationPlatform, Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import type { KeyedAppliedOperation } from "./bolten-legado";
import { legacyQueueAdapter } from "./legacy-queues";
import { getProviderDefinition } from "./registry";
import { buildProviderOffPeriods, type ProviderOffPeriod } from "./status";

type Db = PrismaClient | Prisma.TransactionClient;

export interface ClientScope {
  tenantId: string;
  space: string;
  clientId: string;
}

/**
 * Operações aplicadas do cliente no provider: fila genérica ∪ fila legada,
 * uma por `sequence` (a da legada prevalece — é a origem da cópia).
 */
export async function listAppliedProviderOperations(
  scope: ClientScope,
  platform: IntegrationPlatform,
  db: Db = prisma,
): Promise<KeyedAppliedOperation[]> {
  const framework = await db.providerOperation.findMany({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      clientId: scope.clientId,
      platform,
      status: "APPLIED",
      appliedAt: { not: null },
      externalRef: { not: null },
    },
    select: {
      clientId: true,
      sequence: true,
      externalRef: true,
      kind: true,
      appliedAt: true,
    },
  });
  const bySequence = new Map<number, KeyedAppliedOperation>();
  for (const row of framework) {
    bySequence.set(row.sequence, {
      clientId: row.clientId,
      sequence: row.sequence,
      externalRef: row.externalRef as string,
      kind: row.kind,
      appliedAt: row.appliedAt as Date,
    });
  }
  const legacy = getProviderDefinition(platform)?.legacyQueue
    ? legacyQueueAdapter(platform)
    : null;
  if (legacy) {
    for (const op of await legacy.appliedOperations(db, scope)) {
      bySequence.set(op.sequence, op);
    }
  }
  return [...bySequence.values()].sort(
    (a, b) =>
      a.appliedAt.getTime() - b.appliedAt.getTime() || a.sequence - b.sequence,
  );
}

/** Períodos desligados da conta do cliente no provider (união deduplicada). */
export async function listProviderOffPeriods(
  scope: ClientScope,
  platform: IntegrationPlatform,
  db: Db = prisma,
): Promise<ProviderOffPeriod[]> {
  return buildProviderOffPeriods(
    await listAppliedProviderOperations(scope, platform, db),
  );
}
