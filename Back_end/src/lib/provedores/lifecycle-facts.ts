/**
 * Leitura dos FATOS do ciclo de vida para as operações do Provider Framework
 * (PR 5A.6/5A.7) — usada pela confirmação manual e pelo executor, que
 * revalidam a operação sob lock antes de agir.
 *
 * Só leitura. O estado vem de `loadLifecycleFacts` (teste, faturas,
 * contratos, cadastro) — a etapa do CRM nunca decide nada.
 */

import type { Prisma } from "@prisma/client";
import { BILLING_SPACES } from "@backend/lib/cobranca/repository";
import {
  LIFECYCLE_TENANT_ID,
  lifecycleDealsByClient,
  loadLifecycleFacts,
  operationTimeZone,
  resolveLifecyclePipeline,
} from "@backend/lib/ciclo-vida/repository";
import type { CustomerLifecycleState } from "@backend/lib/ciclo-vida/types";
import { isSpaceId } from "@backend/lib/spaces/config";

type Pipeline = NonNullable<
  Awaited<ReturnType<typeof resolveLifecyclePipeline>>
>;

export interface ClientLifecycleContext {
  tenantId: string;
  space: string;
  /** Negócio do ciclo de hoje; `null` = cliente fora do ciclo. */
  dealId: string | null;
  pipeline: Pipeline | null;
  timeZone: string;
}

/** Resolve (fora de transação) o negócio e o pipeline do ciclo do cliente. */
export async function resolveClientLifecycle(
  scope: { tenantId: string; space: string },
  clientId: string,
): Promise<ClientLifecycleContext> {
  const out: ClientLifecycleContext = {
    ...scope,
    dealId: null,
    pipeline: null,
    timeZone: "UTC",
  };
  if (
    scope.tenantId !== LIFECYCLE_TENANT_ID ||
    !isSpaceId(scope.space) ||
    !BILLING_SPACES.includes(scope.space)
  ) {
    return out;
  }
  const pipeline = await resolveLifecyclePipeline(scope.space);
  if (!pipeline) return out;
  const [ref] = await lifecycleDealsByClient(scope.space, pipeline, clientId);
  if (!ref) return out;
  return {
    ...out,
    dealId: ref.dealId,
    pipeline,
    timeZone: await operationTimeZone(),
  };
}

/** Estado que os FATOS exigem agora (sob o `tx` do chamador). */
export async function lifecycleStateOf(
  tx: Prisma.TransactionClient,
  ctx: ClientLifecycleContext,
  now: Date,
): Promise<CustomerLifecycleState | null> {
  if (!ctx.pipeline || !ctx.dealId || !isSpaceId(ctx.space)) return null;
  const facts = await loadLifecycleFacts(
    tx,
    {
      tenantId: ctx.tenantId,
      space: ctx.space,
      now,
      timeZone: ctx.timeZone,
      pipeline: ctx.pipeline,
    },
    ctx.dealId,
  );
  return facts?.derived ?? null;
}
