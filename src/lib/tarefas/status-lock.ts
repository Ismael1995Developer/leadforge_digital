import type { Prisma } from "@prisma/client";

/** Mesmo lock de conclusão/reabertura, compartilhado com a classificação.
 * Quando ambos forem necessários, adquirir Task ANTES de ProjectPlan. */
export async function acquireTaskStatusLock(
  tx: Prisma.TransactionClient,
  tenantId: string,
  taskId: string,
): Promise<void> {
  const key = `task-status:${tenantId}:${taskId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
}
