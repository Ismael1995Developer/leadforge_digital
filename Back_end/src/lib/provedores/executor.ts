/**
 * Executor automático das operações em providers (PR 5A.7).
 *
 * Fluxo de UMA operação API:
 *
 *   1. CLAIM  (transação curta, sob lock cliente+provider): relê os fatos do
 *      ciclo, revalida que a operação ainda é necessária e grava o LEASE por
 *      CAS (`leaseUntil`, `attempts+1`). COMMIT.
 *   2. CHAMADA EXTERNA, FORA de qualquer transação, com a chave de
 *      idempotência `ProviderOperation.id` (estável entre tentativas).
 *   3. RESULTADO (nova transação, CAS no lease): APPLIED, nova tentativa,
 *      resultado incerto ou escalada para o operador.
 *
 * Regras de segurança:
 *  - o resultado de uma ESCRITA incerta (5xx, timeout, rede, resposta
 *    ilegível) NUNCA é repetido às cegas: vira `outcomeUnknown`; só
 *    `READ_STATUS` (se existir) ou o operador o resolve;
 *  - LEASE EXPIRADO: se o processo morreu durante a chamada, a chamada PODE ter
 *    ocorrido — o lease vencido vira `outcomeUnknown`, nunca "tenta de novo";
 *  - retry só para erro repetível, com `Retry-After` ou o backoff existente
 *    (teto de 1 h) e no máximo 5 tentativas; depois disso (ou em erro que
 *    repetir não resolve) a operação é ESCALADA para o operador;
 *  - orçamento de 45 s por rodada; 3 falhas seguidas de um provider param
 *    ESSE provider na rodada (os outros continuam);
 *  - nenhum erro do provider toca Invoice, Payment, ciclo ou entitlement.
 */

import { randomUUID } from "crypto";
import type { IntegrationPlatform, ProviderOperation } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { logWarn } from "@backend/lib/observability/logger";
import { recordCommercialEventTx } from "@backend/lib/comercial/eventos";
import { LIFECYCLE_TENANT_ID } from "@backend/lib/ciclo-vida/repository";
import type { ProviderAdapter, ProviderRemoteStatus } from "./adapter";
import {
  activeProviderDefinitions,
  asIntegrationPlatform,
  loadWantedProviderKeys,
} from "./client-providers";
import { ProviderError, providerRetryDelaySeconds } from "./errors";
import {
  lifecycleStateOf,
  resolveClientLifecycle,
  type ClientLifecycleContext,
} from "./lifecycle-facts";
import type { ProviderRegistry } from "./registry";
import {
  acquireProviderClientLock,
  bindProvisionedAccount,
  lockBoundAccount,
  planForBinding,
  syncProviderOperation,
  type ProviderScope,
} from "./repository";
import type { ProviderDefinition, ProviderOperationKind } from "./types";
import {
  PROVIDER_EXTERNAL_REF_BASE,
  PROVIDER_EXTERNAL_REF_MAX_LENGTH,
} from "./validation";

export const EXECUTOR_BUDGET_MS = 45_000;
export const EXECUTOR_MAX_ATTEMPTS = 5;
export const EXECUTOR_LEASE_MS = 120_000;
export const EXECUTOR_PROVIDER_FAILURE_STREAK = 3;
const BATCH = 50;
const TX = { timeout: 20_000, maxWait: 10_000 } as const;

export interface ExecutorInput {
  space: string;
  /** Relógio; só testes. */
  clock?: () => Date;
  budgetMs?: number;
  /** Só testes. */
  registry?: ProviderRegistry;
  enabled?: ReadonlySet<string>;
}

export interface ExecutorResult {
  space: string;
  skipped: "disabled" | null;
  applied: number;
  retried: number;
  escalated: number;
  outcomeUnknown: number;
  recoveredExpiredLeases: number;
  verified: number;
  stale: number;
  /** Providers parados na rodada por falhas seguidas ou falta de configuração. */
  stoppedProviders: string[];
  budgetExhausted: boolean;
}

type Settled =
  | { kind: "applied" }
  | { kind: "retry" }
  | { kind: "escalated" }
  | { kind: "unknown" }
  | { kind: "lost" };

const EXPECTED_AFTER: Record<
  Exclude<ProviderOperationKind, "PROVISION">,
  ProviderRemoteStatus[]
> = {
  SUSPEND: ["OFF"],
  REACTIVATE: ["ON"],
  CANCEL: ["TERMINATED"],
};
/** Estado remoto que prova que a escrita NÃO aconteceu. */
const EXPECTED_BEFORE: Record<
  Exclude<ProviderOperationKind, "PROVISION">,
  ProviderRemoteStatus[]
> = {
  SUSPEND: ["ON"],
  REACTIVATE: ["OFF"],
  CANCEL: ["ON", "OFF"],
};

function apiPlatformsOf(defs: readonly ProviderDefinition[]) {
  return defs.filter((def) =>
    Object.values(def.capabilities).some((mode) => mode === "API"),
  );
}

export async function runProviderExecutor(
  input: ExecutorInput,
): Promise<ExecutorResult> {
  const clock = input.clock ?? (() => new Date());
  const startedAt = Date.now();
  const deadline = startedAt + (input.budgetMs ?? EXECUTOR_BUDGET_MS);
  const result: ExecutorResult = {
    space: input.space,
    skipped: null,
    applied: 0,
    retried: 0,
    escalated: 0,
    outcomeUnknown: 0,
    recoveredExpiredLeases: 0,
    verified: 0,
    stale: 0,
    stoppedProviders: [],
    budgetExhausted: false,
  };

  const defs = apiPlatformsOf(
    activeProviderDefinitions({
      registry: input.registry,
      enabled: input.enabled,
    }),
  );
  if (defs.length === 0) return { ...result, skipped: "disabled" };

  const tenantId = LIFECYCLE_TENANT_ID;
  const space = input.space;
  const platforms = defs
    .map((def) => asIntegrationPlatform(def.key))
    .filter((p): p is IntegrationPlatform => p !== null);
  const defOf = new Map(defs.map((def) => [def.key as string, def]));
  const adapters = new Map<string, ProviderAdapter>();
  const adapterOf = (def: ProviderDefinition) => {
    let adapter = adapters.get(def.key);
    if (!adapter && def.adapter) {
      adapter = def.adapter();
      adapters.set(def.key, adapter);
    }
    return adapter ?? null;
  };
  const stopped = new Set<string>();
  const streak = new Map<string, number>();
  const stop = (platform: string) => {
    if (!stopped.has(platform)) {
      stopped.add(platform);
      result.stoppedProviders.push(platform);
    }
  };
  const failed = (platform: string) => {
    const n = (streak.get(platform) ?? 0) + 1;
    streak.set(platform, n);
    if (n >= EXECUTOR_PROVIDER_FAILURE_STREAK) stop(platform);
  };
  const succeeded = (platform: string) => streak.set(platform, 0);
  const outOfBudget = () => {
    if (Date.now() >= deadline) {
      result.budgetExhausted = true;
      return true;
    }
    return false;
  };

  // 1) Lease vencido: a chamada PODE ter ocorrido → resultado incerto.
  result.recoveredExpiredLeases = await recoverExpiredLeases({
    tenantId,
    space,
    platforms,
    now: clock(),
  });

  // 2) Resultado incerto: verifica por READ_STATUS quando dá; senão, operador.
  const unknown = await prisma.providerOperation.findMany({
    where: {
      tenantId,
      space,
      status: "PENDING",
      executionMode: "API",
      escalatedAt: null,
      outcomeUnknown: true,
      leaseUntil: null,
      platform: { in: platforms },
    },
    orderBy: [{ lastAttemptAt: "asc" }, { id: "asc" }],
    take: BATCH,
  });
  for (const op of unknown) {
    if (outOfBudget()) break;
    const def = defOf.get(op.platform);
    if (!def || stopped.has(op.platform)) continue;
    const verified = await verifyUnknown({
      op,
      def,
      adapter: adapterOf(def),
      now: clock(),
    });
    if (verified === "applied" || verified === "cleared") result.verified += 1;
    if (verified === "escalated") result.escalated += 1;
  }

  // 3) Execução.
  const ready = await prisma.providerOperation.findMany({
    where: {
      tenantId,
      space,
      status: "PENDING",
      executionMode: "API",
      escalatedAt: null,
      outcomeUnknown: false,
      leaseUntil: null,
      platform: { in: platforms },
      nextAttemptAt: { lte: clock() },
    },
    orderBy: [{ nextAttemptAt: "asc" }, { id: "asc" }],
    take: BATCH,
  });
  for (const op of ready) {
    if (outOfBudget()) break;
    if (stopped.has(op.platform)) continue;
    const def = defOf.get(op.platform);
    const adapter = def ? adapterOf(def) : null;
    if (!def || !adapter) continue;
    // Sem configuração a operação segue PENDENTE (nenhuma tentativa gasta).
    if (!adapter.isConfigured()) {
      stop(op.platform);
      continue;
    }
    try {
      const settled = await executeOne({ op, def, adapter, clock });
      if (settled.kind === "applied") {
        result.applied += 1;
        succeeded(op.platform);
      } else if (settled.kind === "retry") {
        result.retried += 1;
        failed(op.platform);
      } else if (settled.kind === "escalated") {
        result.escalated += 1;
        failed(op.platform);
      } else if (settled.kind === "unknown") {
        result.outcomeUnknown += 1;
        failed(op.platform);
      } else if (settled.kind === "lost") {
        result.stale += 1;
      }
    } catch (err) {
      // Falha INTERNA nossa (banco etc.): o lease, se gravado, vence e vira
      // resultado incerto; nunca derruba a rodada dos outros providers.
      failed(op.platform);
      await logWarn({
        scope: "provedores",
        action: "executor",
        error: err,
        message: "Falha interna ao executar uma operação em provider.",
        tenantId,
        space,
        metadata: { platform: op.platform, operationId: op.id },
      }).catch(() => undefined);
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// Lease vencido
// ---------------------------------------------------------------------------

async function recoverExpiredLeases(input: {
  tenantId: string;
  space: string;
  platforms: IntegrationPlatform[];
  now: Date;
}): Promise<number> {
  const expired = await prisma.providerOperation.findMany({
    where: {
      tenantId: input.tenantId,
      space: input.space,
      status: "PENDING",
      outcomeUnknown: false,
      leaseUntil: { lt: input.now },
      platform: { in: input.platforms },
    },
    select: { id: true, dealId: true, kind: true, platform: true },
  });
  let recovered = 0;
  for (const op of expired) {
    const done = await prisma.$transaction(async (tx) => {
      const cas = await tx.providerOperation.updateMany({
        where: {
          id: op.id,
          status: "PENDING",
          outcomeUnknown: false,
          leaseUntil: { lt: input.now },
        },
        data: {
          outcomeUnknown: true,
          leaseUntil: null,
          nextAttemptAt: null,
          lastErrorCode: "OUTCOME_UNKNOWN",
        },
      });
      if (cas.count !== 1) return false;
      await recordCommercialEventTx(tx, {
        tenantId: input.tenantId,
        space: input.space,
        type: "provider.outcome_unknown",
        message:
          "Operação em provider interrompida durante a chamada: o resultado é incerto e exige conferência.",
        dealId: op.dealId ?? undefined,
        metadata: {
          kind: op.kind,
          platform: op.platform,
          operationId: op.id,
          cause: "LEASE_EXPIRED",
        },
      });
      return true;
    }, TX);
    if (done) recovered += 1;
  }
  return recovered;
}

// ---------------------------------------------------------------------------
// Resultado incerto
// ---------------------------------------------------------------------------

async function verifyUnknown(input: {
  op: ProviderOperation;
  def: ProviderDefinition;
  adapter: ProviderAdapter | null;
  now: Date;
}): Promise<"applied" | "cleared" | "escalated" | "none"> {
  const { op, def, adapter, now } = input;
  const canRead =
    op.kind !== "PROVISION" &&
    op.externalRef !== null &&
    def.capabilities.READ_STATUS === "API" &&
    typeof adapter?.readStatus === "function" &&
    adapter.isConfigured();

  let remote: ProviderRemoteStatus = "UNKNOWN";
  if (canRead && adapter?.readStatus && op.externalRef) {
    try {
      remote = await adapter.readStatus(op.externalRef, {
        idempotencyKey: op.id,
        requestId: randomUUID(),
      });
    } catch {
      remote = "UNKNOWN";
    }
  }

  const kind = op.kind as Exclude<ProviderOperationKind, "PROVISION">;
  const proves = canRead && op.kind !== "PROVISION";
  const applied = proves && EXPECTED_AFTER[kind].includes(remote);
  const notApplied = proves && EXPECTED_BEFORE[kind].includes(remote);

  return prisma.$transaction(async (tx) => {
    await acquireProviderClientLock(tx, scopeOf(op));
    const where = {
      id: op.id,
      status: "PENDING" as const,
      outcomeUnknown: true,
      leaseUntil: null,
    };
    if (applied) {
      const cas = await tx.providerOperation.updateMany({
        where,
        data: {
          status: "APPLIED",
          appliedAt: now,
          confirmedAt: now,
          confirmedById: null,
          outcomeUnknown: false,
          nextAttemptAt: null,
          lastErrorCode: null,
          note: "Confirmada pela leitura do estado no provider.",
        },
      });
      if (cas.count !== 1) return "none";
      await recordCommercialEventTx(tx, appliedEvent(op, now, "READ_STATUS"));
      return "applied";
    }
    if (notApplied) {
      const cas = await tx.providerOperation.updateMany({
        where,
        data: {
          outcomeUnknown: false,
          lastErrorCode: null,
          nextAttemptAt: now,
        },
      });
      return cas.count === 1 ? "cleared" : "none";
    }
    // Sem como provar: nunca repete; vai para o operador resolver.
    const cas = await tx.providerOperation.updateMany({
      where: { ...where, escalatedAt: null },
      data: { escalatedAt: now, nextAttemptAt: null },
    });
    if (cas.count !== 1) return "none";
    await recordCommercialEventTx(tx, {
      tenantId: op.tenantId,
      space: op.space,
      type: "provider.operation_escalated",
      message:
        "Resultado incerto sem como verificar no provider: a operação foi para o operador resolver.",
      dealId: op.dealId ?? undefined,
      metadata: {
        kind: op.kind,
        platform: op.platform,
        operationId: op.id,
        cause: "OUTCOME_UNKNOWN",
      },
    });
    return "escalated";
  }, TX);
}

// ---------------------------------------------------------------------------
// Execução de UMA operação
// ---------------------------------------------------------------------------

function scopeOf(
  op: Pick<ProviderOperation, "tenantId" | "space" | "clientId" | "platform">,
): ProviderScope {
  return {
    tenantId: op.tenantId,
    space: op.space,
    clientId: op.clientId,
    platform: op.platform,
  };
}

function appliedEvent(
  op: Pick<
    ProviderOperation,
    "tenantId" | "space" | "dealId" | "kind" | "platform" | "id"
  >,
  appliedAt: Date,
  via: "API" | "READ_STATUS",
) {
  return {
    tenantId: op.tenantId,
    space: op.space,
    type: "provider.operation_applied" as const,
    message: `Operação ${op.kind} aplicada no provider (${via === "API" ? "automático" : "verificada por leitura"}).`,
    dealId: op.dealId ?? undefined,
    metadata: {
      kind: op.kind,
      platform: op.platform,
      operationId: op.id,
      executionMode: "API",
      via,
      appliedAt: appliedAt.toISOString(),
    },
  };
}

type Claim =
  | {
      kind: "claimed";
      lease: Date;
      attempts: number;
      profile: { clientName: string; contactEmail: string | null };
    }
  | { kind: "stale" }
  | { kind: "lost" };

async function claim(
  op: ProviderOperation,
  def: ProviderDefinition,
  now: Date,
  lifecycle: ClientLifecycleContext,
): Promise<Claim> {
  const scope = scopeOf(op);
  return prisma.$transaction(async (tx): Promise<Claim> => {
    await acquireProviderClientLock(tx, scope);
    const binding = await lockBoundAccount(tx, scope);
    const row = await tx.providerOperation.findFirst({
      where: { id: op.id, tenantId: op.tenantId, space: op.space },
    });
    if (
      !row ||
      row.status !== "PENDING" ||
      row.leaseUntil !== null ||
      row.outcomeUnknown ||
      row.escalatedAt !== null ||
      row.executionMode !== "API"
    ) {
      return { kind: "lost" };
    }
    // Revalida SOB o lock: o ciclo pode ter mudado desde que a linha foi lida.
    const state = await lifecycleStateOf(tx, lifecycle, now);
    const wanted = (
      await loadWantedProviderKeys(tx, scope, lifecycle.dealId)
    ).has(def.key);
    const plan = await planForBinding(tx, scope, binding, {
      def,
      lifecycleState: state,
      wanted,
    });
    if (plan.pending?.id !== row.id || plan.decision.cancel !== null) {
      await syncProviderOperation(tx, {
        ...scope,
        def,
        dealId: lifecycle.dealId ?? row.dealId,
        lifecycleState: state,
        wanted,
        now,
      });
      return { kind: "stale" };
    }
    const lease = new Date(now.getTime() + EXECUTOR_LEASE_MS);
    const cas = await tx.providerOperation.updateMany({
      where: {
        id: row.id,
        status: "PENDING",
        leaseUntil: null,
        outcomeUnknown: false,
        escalatedAt: null,
      },
      data: {
        leaseUntil: lease,
        attempts: { increment: 1 },
        lastAttemptAt: now,
        nextAttemptAt: null,
      },
    });
    if (cas.count !== 1) return { kind: "lost" };
    const client = await tx.client.findFirst({
      where: { id: row.clientId, tenantId: row.tenantId, space: row.space },
      select: { companyName: true, email: true },
    });
    return {
      kind: "claimed",
      lease,
      attempts: row.attempts + 1,
      profile: {
        clientName: client?.companyName ?? "Cliente",
        contactEmail: client?.email ?? null,
      },
    };
  }, TX);
}

async function executeOne(input: {
  op: ProviderOperation;
  def: ProviderDefinition;
  adapter: ProviderAdapter;
  clock: () => Date;
}): Promise<Settled> {
  const { op, def, adapter, clock } = input;
  const lifecycle = await resolveClientLifecycle(
    { tenantId: op.tenantId, space: op.space },
    op.clientId,
  );
  const claimed = await claim(op, def, clock(), lifecycle);
  if (claimed.kind !== "claimed") return { kind: "lost" };

  const ctx = { idempotencyKey: op.id, requestId: randomUUID() };
  let externalRef: string | null = op.externalRef;
  let providerError: ProviderError | null = null;
  try {
    // ---- chamada externa: FORA de qualquer transação ----
    if (op.kind === "PROVISION") {
      if (!adapter.provision)
        throw new ProviderError({ code: "VALIDATION_ERROR" });
      const out = await adapter.provision(claimed.profile, ctx);
      const ref = String(out.externalRef ?? "").trim();
      const validRef =
        ref.length > 0 &&
        ref.length <= PROVIDER_EXTERNAL_REF_MAX_LENGTH &&
        PROVIDER_EXTERNAL_REF_BASE.test(ref) &&
        (!def.externalRef || def.externalRef.pattern.test(ref));
      // A conta PODE ter sido criada: id ilegível = resultado incerto.
      if (!validRef) throw new ProviderError({ code: "OUTCOME_UNKNOWN" });
      externalRef = ref;
    } else {
      const method =
        op.kind === "SUSPEND"
          ? adapter.suspend
          : op.kind === "REACTIVATE"
            ? adapter.reactivate
            : adapter.cancel;
      if (!method || !op.externalRef)
        throw new ProviderError({ code: "VALIDATION_ERROR" });
      await method.call(adapter, op.externalRef, ctx);
    }
  } catch (err) {
    providerError =
      err instanceof ProviderError
        ? err
        : // Erro inesperado do adapter depois de possivelmente enviar: incerto.
          new ProviderError({ code: "OUTCOME_UNKNOWN" });
  }

  const now = clock();
  if (!providerError) {
    return settleSuccess({ op, lease: claimed.lease, externalRef, now });
  }
  return settleFailure({
    op,
    lease: claimed.lease,
    attempts: claimed.attempts,
    error: providerError,
    now,
  });
}

async function settleSuccess(input: {
  op: ProviderOperation;
  lease: Date;
  externalRef: string | null;
  now: Date;
}): Promise<Settled> {
  const { op, lease, externalRef, now } = input;
  try {
    return await prisma.$transaction(async (tx): Promise<Settled> => {
      await acquireProviderClientLock(tx, scopeOf(op));
      const cas = await tx.providerOperation.updateMany({
        where: { id: op.id, status: "PENDING", leaseUntil: lease },
        data: {
          status: "APPLIED",
          appliedAt: now,
          confirmedAt: now,
          confirmedById: null,
          leaseUntil: null,
          nextAttemptAt: null,
          lastErrorCode: null,
          externalRef,
        },
      });
      if (cas.count !== 1) return { kind: "lost" };
      if (op.kind === "PROVISION" && externalRef) {
        const bound = await bindProvisionedAccount(tx, {
          ...scopeOf(op),
          externalRef,
          appliedAt: now,
          actorId: null,
        });
        await tx.providerOperation.update({
          where: { id: op.id },
          data: { integrationId: bound.integrationId },
        });
      }
      await recordCommercialEventTx(tx, appliedEvent(op, now, "API"));
      return { kind: "applied" };
    }, TX);
  } catch (err) {
    // O provider APLICOU, mas não conseguimos gravar (ex.: conta já vinculada a
    // outro cliente): incerto para o operador conferir — nunca repete.
    await markUnknown(op, lease, now);
    await logWarn({
      scope: "provedores",
      action: "executor-settle",
      error: err,
      message:
        "A operação foi aplicada no provider, mas o registro falhou; resultado marcado como incerto.",
      tenantId: op.tenantId,
      space: op.space,
      metadata: { platform: op.platform, operationId: op.id },
    }).catch(() => undefined);
    return { kind: "unknown" };
  }
}

async function markUnknown(
  op: ProviderOperation,
  lease: Date,
  now: Date,
): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const cas = await tx.providerOperation.updateMany({
      where: { id: op.id, status: "PENDING", leaseUntil: lease },
      data: {
        outcomeUnknown: true,
        leaseUntil: null,
        nextAttemptAt: null,
        lastErrorCode: "OUTCOME_UNKNOWN",
      },
    });
    if (cas.count !== 1) return false;
    await recordCommercialEventTx(tx, {
      tenantId: op.tenantId,
      space: op.space,
      type: "provider.outcome_unknown",
      message:
        "Não é possível saber se o provider aplicou a operação: conferir antes de repetir.",
      dealId: op.dealId ?? undefined,
      metadata: {
        kind: op.kind,
        platform: op.platform,
        operationId: op.id,
        at: now.toISOString(),
      },
    });
    return true;
  }, TX);
}

async function settleFailure(input: {
  op: ProviderOperation;
  lease: Date;
  attempts: number;
  error: ProviderError;
  now: Date;
}): Promise<Settled> {
  const { op, lease, attempts, error, now } = input;

  if (error.code === "OUTCOME_UNKNOWN") {
    return (await markUnknown(op, lease, now))
      ? { kind: "unknown" }
      : { kind: "lost" };
  }

  // Repetível e dentro do teto: nova tentativa no horário do provider (ou backoff).
  if (error.retryable && attempts < EXECUTOR_MAX_ATTEMPTS) {
    const delay = providerRetryDelaySeconds(error.retryAfterSeconds, attempts);
    const cas = await prisma.providerOperation.updateMany({
      where: { id: op.id, status: "PENDING", leaseUntil: lease },
      data: {
        leaseUntil: null,
        nextAttemptAt: new Date(now.getTime() + delay * 1000),
        lastErrorCode: error.code,
      },
    });
    return cas.count === 1 ? { kind: "retry" } : { kind: "lost" };
  }

  // Esgotou as tentativas ou repetir não resolve: vira pendência do operador.
  return prisma.$transaction(async (tx): Promise<Settled> => {
    const cas = await tx.providerOperation.updateMany({
      where: { id: op.id, status: "PENDING", leaseUntil: lease },
      data: {
        leaseUntil: null,
        nextAttemptAt: null,
        escalatedAt: now,
        lastErrorCode: error.code,
      },
    });
    if (cas.count !== 1) return { kind: "lost" };
    await recordCommercialEventTx(tx, {
      tenantId: op.tenantId,
      space: op.space,
      type: "provider.operation_escalated",
      message: `Operação ${op.kind} não pôde ser feita automaticamente (${error.code}): passou para o operador.`,
      dealId: op.dealId ?? undefined,
      metadata: {
        kind: op.kind,
        platform: op.platform,
        operationId: op.id,
        code: error.code,
        attempts,
      },
    });
    return { kind: "escalated" };
  }, TX);
}
