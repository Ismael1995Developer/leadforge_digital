/**
 * Planner do Provider Framework (PR 5A.4): leva a fila de operações de UM
 * cliente, provider a provider, ao que o ciclo de vida exige AGORA.
 *
 * Quem manda:
 *  - ciclo de vida (fatos relidos aqui) = estado operacional desejado;
 *  - entitlement / `purchase.addons` = direito → só autoriza criar a conta;
 *  - `ProviderOperation` = efeito/estado no provider;
 *  - CRM = projeção (a etapa do negócio NUNCA é lida para decidir).
 *
 * NÃO confia em nada vindo do caller: o estado do ciclo é reconstruído por
 * `loadLifecycleFacts` DENTRO da transação de cada provider, depois do lock
 * cliente+provider; o vínculo é relido pelo repositório. Cada provider tem a
 * sua transação — falha de um nunca desfaz nem atrasa os outros.
 *
 * É chamado DEPOIS do commit do reconcile (nunca dentro do lock do Deal) e
 * não faz chamada de rede. Trava vazia = zero leitura e zero escrita.
 */

import { prisma } from "@/lib/prisma";
import { logWarn } from "@/lib/observability/logger";
import { BILLING_SPACES } from "@/lib/cobranca/repository";
import {
  LIFECYCLE_TENANT_ID,
  lifecycleDealsByClient,
  loadLifecycleFacts,
  operationTimeZone,
  resolveLifecyclePipeline,
  type LifecycleContext,
} from "@/lib/ciclo-vida/repository";
import { isSpaceId } from "@/lib/spaces/config";
import {
  activeProviderDefinitions,
  asIntegrationPlatform,
  governedDefinitions,
  loadWantedProviderKeys,
} from "./client-providers";
import {
  acquireProviderClientLock,
  cancelPendingOperation,
  syncProviderOperation,
  type ProviderSyncOutcome,
} from "./repository";
import type { ProviderRegistry } from "./registry";

export interface SyncClientProvidersInput {
  tenantId: string;
  space: string;
  clientId: string;
  now?: Date;
  /** Só testes. */
  registry?: ProviderRegistry;
  /** Só testes: ignora o ambiente. */
  enabled?: ReadonlySet<string>;
}

export interface SyncClientProvidersResult {
  skipped: "disabled" | "out_of_scope" | "no_pipeline" | null;
  providers: { platform: string; outcome: ProviderSyncOutcome }[];
  errors: number;
}

const TX_OPTIONS = { timeout: 20_000, maxWait: 10_000 } as const;

export async function syncProviderOperationsForClient(
  input: SyncClientProvidersInput,
): Promise<SyncClientProvidersResult> {
  const result: SyncClientProvidersResult = {
    skipped: null,
    providers: [],
    errors: 0,
  };
  const defs = activeProviderDefinitions({
    registry: input.registry,
    enabled: input.enabled,
  });
  if (defs.length === 0) return { ...result, skipped: "disabled" };

  // Mesmo recorte do ciclo de vida: sem ele não há estado desejado.
  if (
    input.tenantId !== LIFECYCLE_TENANT_ID ||
    !isSpaceId(input.space) ||
    !BILLING_SPACES.includes(input.space)
  ) {
    return { ...result, skipped: "out_of_scope" };
  }
  const pipeline = await resolveLifecyclePipeline(input.space);
  if (!pipeline) return { ...result, skipped: "no_pipeline" };

  const now = input.now ?? new Date();
  const ctx: LifecycleContext = {
    tenantId: input.tenantId,
    space: input.space,
    now,
    timeZone: await operationTimeZone(),
    pipeline,
  };
  const scope = {
    tenantId: input.tenantId,
    space: input.space,
    clientId: input.clientId,
  };
  const [deal] = await lifecycleDealsByClient(
    input.space,
    pipeline,
    input.clientId,
  );
  const dealId = deal?.dealId ?? null;

  // Filtro barato, fora de transação: só entra em transação quem é governado.
  const governed = await governedDefinitions(prisma, scope, dealId, defs);

  for (const { def } of governed) {
    const platform = asIntegrationPlatform(def.key);
    if (!platform) continue;
    try {
      const outcome = await prisma.$transaction(async (tx) => {
        const providerScope = { ...scope, platform };
        await acquireProviderClientLock(tx, providerScope);
        // Fatos e direito RELIDOS sob o lock; nada do caller vale.
        const facts = dealId ? await loadLifecycleFacts(tx, ctx, dealId) : null;
        const wanted = (await loadWantedProviderKeys(tx, scope, dealId)).has(
          def.key,
        );
        return syncProviderOperation(tx, {
          ...providerScope,
          def,
          dealId,
          lifecycleState: facts?.derived ?? null,
          wanted,
          now,
        });
      }, TX_OPTIONS);
      result.providers.push({ platform: def.key, outcome });
    } catch (err) {
      // Falha de UM provider não derruba os outros nem o ciclo; a próxima
      // rodada refaz a partir dos fatos.
      result.errors += 1;
      await logWarn({
        scope: "provedores",
        action: "planner",
        error: err,
        message: `Cliente ${input.clientId}: o planner de ${def.key} não concluiu; a próxima reconciliação tenta de novo.`,
        tenantId: input.tenantId,
        space: input.space,
        metadata: { platform: def.key },
      }).catch(() => undefined);
    }
  }
  return result;
}

/**
 * Cancela as pendências de clientes que SAÍRAM do ciclo de vida (negócio
 * excluído): ninguém mais os reconcilia, então o planner nunca chegaria neles.
 * Só toca o que foi pedido ANTES da rodada, só das plataformas ligadas, e
 * nunca cancela operação em execução ou incerta (o repositório recusa).
 */
export async function cancelProviderOperationsOutsideLifecycle(input: {
  tenantId: string;
  space: string;
  evaluatedClientIds: readonly string[];
  cycleStartedAt: Date;
  now: Date;
  registry?: ProviderRegistry;
  enabled?: ReadonlySet<string>;
}): Promise<number> {
  const defs = activeProviderDefinitions({
    registry: input.registry,
    enabled: input.enabled,
  });
  if (defs.length === 0) return 0;
  const platforms = defs
    .map((def) => asIntegrationPlatform(def.key))
    .filter((p): p is NonNullable<typeof p> => p !== null);

  const orphans = await prisma.providerOperation.findMany({
    where: {
      tenantId: input.tenantId,
      space: input.space,
      status: "PENDING",
      platform: { in: platforms },
      requestedAt: { lt: input.cycleStartedAt },
      clientId: { notIn: [...input.evaluatedClientIds] },
    },
    select: {
      id: true,
      clientId: true,
      dealId: true,
      kind: true,
      platform: true,
    },
  });
  let cancelled = 0;
  for (const orphan of orphans) {
    await prisma.$transaction(async (tx) => {
      await acquireProviderClientLock(tx, {
        tenantId: input.tenantId,
        space: input.space,
        clientId: orphan.clientId,
        platform: orphan.platform,
      });
      const done = await cancelPendingOperation(tx, {
        tenantId: input.tenantId,
        space: input.space,
        operation: orphan,
        reason: "SYSTEM_STALE",
        note: "Cliente fora do ciclo de vida.",
        now: input.now,
      });
      if (done === "cancelled") cancelled += 1;
    }, TX_OPTIONS);
  }
  return cancelled;
}
