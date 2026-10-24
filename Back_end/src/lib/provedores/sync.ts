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
 *
 * Provider com fila própria (Bolten, 5B.1): em `shadow` o planner só compara
 * as decisões com a fila legada (nada gravado); em `framework` a fila legada
 * é copiada (idempotente) para a genérica ANTES de decidir.
 */

import { prisma } from "@backend/lib/prisma";
import { logWarn } from "@backend/lib/observability/logger";
import { BILLING_SPACES } from "@backend/lib/cobranca/repository";
import {
  LIFECYCLE_TENANT_ID,
  lifecycleDealsByClient,
  loadLifecycleFacts,
  operationTimeZone,
  resolveLifecyclePipeline,
  type LifecycleContext,
} from "@backend/lib/ciclo-vida/repository";
import { isSpaceId } from "@backend/lib/spaces/config";
import {
  activeProviderDefinitions,
  asIntegrationPlatform,
  governedDefinitions,
  loadWantedProviderKeys,
} from "./client-providers";
import { enabledProviderPlatforms } from "./flag";
import { legacyQueueModeOf } from "./legacy-queue";
import { legacyQueueAdapter } from "./legacy-queues";
import { currentProviderRegistry } from "./registry";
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
  const enabled = input.enabled ?? enabledProviderPlatforms();
  // Fila própria em `shadow`: só compara (não depende da trava, não grava).
  const shadowDefs = (input.registry ?? currentProviderRegistry())
    .list()
    .filter(
      (def) => def.legacyQueue && legacyQueueModeOf(def, enabled) === "shadow",
    );
  if (defs.length === 0 && shadowDefs.length === 0) {
    return { ...result, skipped: "disabled" };
  }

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

  if (shadowDefs.length > 0) {
    const facts = dealId ? await loadLifecycleFacts(prisma, ctx, dealId) : null;
    for (const def of shadowDefs) {
      try {
        await legacyQueueAdapter(def.key)?.shadow({
          ...scope,
          dealId,
          lifecycle: facts?.derived ?? null,
        });
      } catch (err) {
        result.errors += 1;
        await logWarn({
          scope: "provedores",
          action: "shadow",
          error: err,
          message: `Cliente ${input.clientId}: a comparação shadow de ${def.key} não concluiu.`,
          tenantId: input.tenantId,
          space: input.space,
          metadata: { platform: def.key },
        }).catch(() => undefined);
      }
    }
  }
  if (defs.length === 0) return result;

  // Fila própria no cutover: a genérica fica em dia com a legada ANTES de
  // decidir (mesma ordem de locks da cópia: fila legada → cliente+provider).
  // Se a cópia falhar, o provider NÃO é planejado nesta rodada — decidir
  // sobre uma cópia incompleta poderia pedir de novo o que já foi pedido.
  const blocked = new Set<string>();
  for (const def of defs) {
    const legacy = def.legacyQueue ? legacyQueueAdapter(def.key) : null;
    if (!legacy) continue;
    try {
      const copy = await prisma.$transaction(
        (tx) => legacy.beforeFrameworkSync(tx, scope),
        TX_OPTIONS,
      );
      if (copy.conflicts.length > 0) {
        await logWarn({
          scope: "provedores",
          action: "legacy-copy",
          message: `Cliente ${input.clientId}: a cópia da fila legada de ${def.key} tem conflitos; ver o relatório de paridade.`,
          tenantId: input.tenantId,
          space: input.space,
          metadata: {
            platform: def.key,
            conflicts: copy.conflicts.map((c) => ({
              sequence: c.sequence,
              reason: c.reason,
            })),
          },
        }).catch(() => undefined);
      }
    } catch (err) {
      blocked.add(def.key);
      result.errors += 1;
      await logWarn({
        scope: "provedores",
        action: "legacy-copy",
        error: err,
        message: `Cliente ${input.clientId}: a cópia da fila legada de ${def.key} falhou; o provider fica para a próxima rodada.`,
        tenantId: input.tenantId,
        space: input.space,
        metadata: { platform: def.key },
      }).catch(() => undefined);
    }
  }

  // Filtro barato, fora de transação: só entra em transação quem é governado.
  const governed = await governedDefinitions(
    prisma,
    scope,
    dealId,
    defs.filter((def) => !blocked.has(def.key)),
  );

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
