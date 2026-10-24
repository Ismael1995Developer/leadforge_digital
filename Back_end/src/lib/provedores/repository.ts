/**
 * Fila genérica de operações em providers (PR 5A.3) — leitura e gravação.
 *
 * `ProviderOperation` é a fonte de verdade OPERACIONAL do que precisa ser feito
 * (por API ou por um operador) em cada provider e do que já foi aplicado. A
 * trilha (`CommercialFlowEvent`) conta a história no negócio. NADA aqui chama
 * rede: o executor (5A.7) lê a fila e chama o adapter FORA de transação.
 *
 * Locks (advisory de transação), sempre nesta ordem — quem confirmar ou
 * executar uma operação tem de repetir:
 *  1. o do CLIENTE + provider (`acquireProviderClientLock`);
 *  2. o da CONTA no provider (`acquireProviderAccountLock`) — a operação é
 *     executada na conta, e uma conta pode mudar de cliente: dois clientes
 *     nunca decidem sobre a mesma conta ao mesmo tempo.
 * O vínculo é RELIDO depois do lock da conta (pode ter mudado na espera).
 *
 * O banco é o árbitro final: no máximo uma PENDING por cliente+provider e uma
 * por conta (índices únicos parciais da migration) e `dedupKey` único. A sync
 * resolve o conflito ANTES de gravar; se mesmo assim o banco recusar, é
 * anomalia e o erro sobe (nunca é engolido).
 *
 * Operação com lease (em execução) ou com resultado incerto NUNCA é cancelada
 * em silêncio: o provider pode já ter aplicado, e cancelar perderia o rastro.
 */

import type {
  IntegrationPlatform,
  Prisma,
  PrismaClient,
  ProviderExecutionMode,
  ProviderOperationKind,
} from "@prisma/client";
import { ConflictError } from "@backend/lib/api-errors";
import { recordCommercialEventTx } from "@backend/lib/comercial/eventos";
import type { CustomerLifecycleState } from "@backend/lib/ciclo-vida/types";
import { frameworkGoverns } from "./legacy-queue";
import {
  decideProviderOperation,
  type ProviderBindingRef,
  type ProviderOperationDecision,
} from "./status";
import type {
  ProviderDefinition,
  ProviderOperationCancelReason,
} from "./types";

type Db = PrismaClient | Prisma.TransactionClient;

export interface ProviderScope {
  tenantId: string;
  space: string;
  clientId: string;
  platform: IntegrationPlatform;
}

export interface LiveBinding extends ProviderBindingRef {
  integrationId: string;
}

const CANCEL_MESSAGE: Record<ProviderOperationCancelReason, string> = {
  SYSTEM_STALE:
    "Operação em provider pendente cancelada: o ciclo de vida mudou e ela não é mais necessária.",
  LINK_REMOVED:
    "Operação em provider pendente cancelada: o cliente não tem mais conta vinculada.",
  BINDING_CHANGED:
    "Operação em provider pendente cancelada: o vínculo passou a apontar para outra conta.",
};

/** Nota gravada na operação de OUTRO cliente cancelada porque a conta mudou de dono. */
const ACCOUNT_MOVED_NOTE = "A conta passou a ser de outro cliente.";

export async function acquireProviderClientLock(
  tx: Prisma.TransactionClient,
  scope: ProviderScope,
): Promise<void> {
  const key = `provider-op:${scope.tenantId}:${scope.space}:${scope.platform}:${scope.clientId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
}

export async function acquireProviderAccountLock(
  tx: Prisma.TransactionClient,
  scope: Pick<ProviderScope, "tenantId" | "space" | "platform">,
  externalRef: string,
): Promise<void> {
  const key = `provider-account:${scope.tenantId}:${scope.space}:${scope.platform}:${externalRef}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
}

/** Conta vinculada AGORA ao cliente: vínculo vivo, com id externo. */
export async function readLiveBinding(
  db: Db,
  scope: ProviderScope,
): Promise<LiveBinding | null> {
  const integration = await db.clientIntegration.findFirst({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      clientId: scope.clientId,
      platform: scope.platform,
      deletedAt: null,
      externalId: { not: null },
    },
    select: { id: true, externalId: true },
  });
  return integration?.externalId
    ? { integrationId: integration.id, externalRef: integration.externalId }
    : null;
}

/**
 * Lê o vínculo do cliente e trava a conta dele. Como o vínculo pode mudar
 * enquanto se espera o lock, ele é RELIDO depois: só segue quando a conta
 * travada é a que o cliente tem de fato.
 */
export async function lockBoundAccount(
  tx: Prisma.TransactionClient,
  scope: ProviderScope,
): Promise<LiveBinding | null> {
  let binding = await readLiveBinding(tx, scope);
  for (let attempt = 0; binding && attempt < 3; attempt += 1) {
    await acquireProviderAccountLock(tx, scope, binding.externalRef);
    const fresh = await readLiveBinding(tx, scope);
    if (fresh?.externalRef === binding.externalRef) return fresh;
    binding = fresh;
  }
  if (binding) {
    throw new Error(
      "O vínculo do cliente no provider mudou repetidamente durante a sincronização.",
    );
  }
  return null;
}

export interface ProviderPendingRow {
  id: string;
  clientId: string;
  dealId: string | null;
  platform: IntegrationPlatform;
  kind: ProviderOperationKind;
  externalRef: string | null;
  leaseUntil: Date | null;
  outcomeUnknown: boolean;
}

const PENDING_SELECT = {
  id: true,
  clientId: true,
  dealId: true,
  platform: true,
  kind: true,
  externalRef: true,
  leaseUntil: true,
  outcomeUnknown: true,
} as const;

export interface ProviderOperationPlan {
  binding: LiveBinding | null;
  /** Operação aberta DESTE cliente neste provider. */
  pending: ProviderPendingRow | null;
  /** Última operação aplicada da conta vinculada agora. */
  lastApplied: ProviderOperationKind | null;
  decision: ProviderOperationDecision;
  /**
   * Pendências de OUTROS clientes para a conta que hoje é deste — velhas por
   * definição (uma conta pertence a um cliente só) e canceladas sempre.
   */
  foreign: (ProviderPendingRow & { reason: ProviderOperationCancelReason })[];
}

/** Monta o plano para um vínculo já lido. Só SELECTs. */
export async function planForBinding(
  db: Db,
  scope: ProviderScope,
  binding: LiveBinding | null,
  input: {
    def: ProviderDefinition;
    lifecycleState: CustomerLifecycleState | null;
    /** Provider "querido": entitlement ativo ou add-on da compra/teste. */
    wanted: boolean;
  },
): Promise<ProviderOperationPlan> {
  const pending = await db.providerOperation.findFirst({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      clientId: scope.clientId,
      platform: scope.platform,
      status: "PENDING",
    },
    select: PENDING_SELECT,
  });

  // Da CONTA, não do cliente: é a conta que está ligada ou desligada lá. A
  // ordem é a da confirmação — só nasce operação nova depois de a anterior ser
  // resolvida, então a mais recente aplicada é o estado atual.
  const lastApplied = binding
    ? await db.providerOperation.findFirst({
        where: {
          tenantId: scope.tenantId,
          space: scope.space,
          platform: scope.platform,
          externalRef: binding.externalRef,
          status: "APPLIED",
        },
        orderBy: [{ confirmedAt: "desc" }, { createdAt: "desc" }],
        select: { kind: true },
      })
    : null;

  const foreignRows = binding
    ? await db.providerOperation.findMany({
        where: {
          tenantId: scope.tenantId,
          space: scope.space,
          platform: scope.platform,
          externalRef: binding.externalRef,
          status: "PENDING",
          NOT: { clientId: scope.clientId },
        },
        select: PENDING_SELECT,
      })
    : [];
  const foreign: ProviderOperationPlan["foreign"] = [];
  for (const row of foreignRows) {
    const formerOwner = await readLiveBinding(db, {
      ...scope,
      clientId: row.clientId,
    });
    foreign.push({
      ...row,
      reason: formerOwner ? "BINDING_CHANGED" : "LINK_REMOVED",
    });
  }

  const decision = decideProviderOperation({
    def: input.def,
    lifecycle: input.lifecycleState,
    binding: binding ? { externalRef: binding.externalRef } : null,
    lastApplied: lastApplied?.kind ?? null,
    pending: pending
      ? { kind: pending.kind, externalRef: pending.externalRef }
      : null,
    wanted: input.wanted,
  });
  return {
    binding,
    pending,
    lastApplied: lastApplied?.kind ?? null,
    decision,
    foreign,
  };
}

/** O que a sync faria — SOMENTE LEITURA, sem lock. Base da prévia admin. */
export async function planProviderOperation(
  db: Db,
  scope: ProviderScope,
  input: {
    def: ProviderDefinition;
    lifecycleState: CustomerLifecycleState | null;
    wanted: boolean;
  },
): Promise<ProviderOperationPlan> {
  return planForBinding(db, scope, await readLiveBinding(db, scope), input);
}

export type CancelPendingResult = "cancelled" | "blocked" | "gone";

/**
 * Cancela UMA operação pendente, pelo sistema, e conta isso na trilha do
 * negócio. Condicional: se outra transação já a resolveu, nada é
 * sobrescrito. Operação com lease ou com resultado incerto é `blocked`.
 */
export async function cancelPendingOperation(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    space: string;
    operation: Pick<ProviderPendingRow, "id" | "dealId" | "kind" | "platform">;
    reason: ProviderOperationCancelReason;
    note?: string;
    now: Date;
  },
): Promise<CancelPendingResult> {
  const result = await tx.providerOperation.updateMany({
    where: {
      id: input.operation.id,
      status: "PENDING",
      leaseUntil: null,
      outcomeUnknown: false,
    },
    data: {
      status: "CANCELLED",
      cancelledAt: input.now,
      cancelReason: input.reason,
      ...(input.note ? { note: input.note } : {}),
    },
  });
  if (result.count !== 1) {
    const still = await tx.providerOperation.findFirst({
      where: { id: input.operation.id, status: "PENDING" },
      select: { id: true },
    });
    return still ? "blocked" : "gone";
  }
  await recordCommercialEventTx(tx, {
    tenantId: input.tenantId,
    space: input.space,
    type: "provider.operation_cancelled",
    message: CANCEL_MESSAGE[input.reason],
    dealId: input.operation.dealId ?? undefined,
    metadata: {
      kind: input.operation.kind,
      platform: input.operation.platform,
      operationId: input.operation.id,
      reason: input.reason,
    },
  });
  return "cancelled";
}

export interface ProviderSyncOutcome {
  cancelled: ProviderOperationCancelReason | null;
  created: ProviderOperationKind | null;
  createdExecution: ProviderExecutionMode | null;
  foreignCancelled: number;
  /** Havia operação a cancelar, mas ela está em execução/incerta. */
  blocked: boolean;
  /** Havia o que fazer, mas o provider não tem a capability. */
  unsupported: ProviderOperationKind | null;
}

/**
 * Leva a fila do cliente neste provider ao que o ciclo de vida exige AGORA.
 * Idempotente: rodar de novo sem fato novo não grava nada.
 *
 * Tem de ser chamada dentro de uma transação PRÓPRIA do planner (nunca na do
 * reconcile). Erro aqui (inclusive violação de unicidade) NÃO é engolido.
 */
export async function syncProviderOperation(
  tx: Prisma.TransactionClient,
  input: ProviderScope & {
    def: ProviderDefinition;
    dealId: string | null;
    /** Estado DERIVADO do ciclo; `null` = cliente fora do ciclo. */
    lifecycleState: CustomerLifecycleState | null;
    wanted: boolean;
    now: Date;
  },
): Promise<ProviderSyncOutcome> {
  // Provider com fila própria (Bolten) só grava aqui depois do cutover
  // (`BOLTEN_QUEUE=framework`); antes disso a fila dele é a legada.
  if (!frameworkGoverns(input.def) || input.def.key !== input.platform) {
    throw new Error(
      "Provider com fila própria (ou plataforma divergente) não usa a fila do framework.",
    );
  }
  const scope: ProviderScope = {
    tenantId: input.tenantId,
    space: input.space,
    clientId: input.clientId,
    platform: input.platform,
  };
  await acquireProviderClientLock(tx, scope);
  const binding = await lockBoundAccount(tx, scope);
  const plan = await planForBinding(tx, scope, binding, {
    def: input.def,
    lifecycleState: input.lifecycleState,
    wanted: input.wanted,
  });

  const outcome: ProviderSyncOutcome = {
    cancelled: null,
    created: null,
    createdExecution: null,
    foreignCancelled: 0,
    blocked: false,
    unsupported: plan.decision.unsupported,
  };
  const { decision } = plan;

  if (decision.cancel && plan.pending) {
    const done = await cancelPendingOperation(tx, {
      tenantId: input.tenantId,
      space: input.space,
      operation: plan.pending,
      reason: decision.cancel,
      now: input.now,
    });
    if (done === "cancelled") outcome.cancelled = decision.cancel;
    if (done === "blocked") outcome.blocked = true;
  }

  // A conta é deste cliente agora: a pendência que outro cliente deixou para
  // ela não pode ser aplicada — e tem de sair ANTES de abrir a nova, ou haveria
  // duas operações pendentes para a mesma conta.
  for (const stale of plan.foreign) {
    const done = await cancelPendingOperation(tx, {
      tenantId: input.tenantId,
      space: input.space,
      operation: stale,
      reason: stale.reason,
      note: ACCOUNT_MOVED_NOTE,
      now: input.now,
    });
    if (done === "cancelled") outcome.foreignCancelled += 1;
    if (done === "blocked") outcome.blocked = true;
  }

  // Algo que não pode ser cancelado ainda ocupa o lugar: não se abre outra por
  // cima (o banco recusaria) — a próxima sync decide quando ela resolver.
  if (
    outcome.blocked ||
    !decision.create ||
    !decision.execution ||
    !input.lifecycleState
  ) {
    return outcome;
  }

  const last = await tx.providerOperation.aggregate({
    where: {
      tenantId: input.tenantId,
      space: input.space,
      clientId: input.clientId,
      platform: input.platform,
    },
    _max: { sequence: true },
  });
  const sequence = (last._max.sequence ?? 0) + 1;
  // `create` puro, sem ON CONFLICT: sob os dois locks e com o que estava velho
  // já cancelado, o banco não tem por que recusar. Se recusar (dedupKey ou um
  // dos índices de PENDING única), há um escritor fora deste fluxo — e isso tem
  // de aparecer, não sumir.
  const created = await tx.providerOperation.create({
    data: {
      tenantId: input.tenantId,
      space: input.space,
      clientId: input.clientId,
      dealId: input.dealId,
      platform: input.platform,
      integrationId: binding?.integrationId ?? null,
      // PROVISION cria conta NOVA: nasce sem id (mesmo se o vínculo antigo
      // ainda existe, encerrado por um CANCEL aplicado).
      externalRef:
        decision.create === "PROVISION" ? null : (binding?.externalRef ?? null),
      kind: decision.create,
      executionMode: decision.execution,
      status: "PENDING",
      sequence,
      requestedAt: input.now,
      reason: input.lifecycleState,
      dedupKey: `${input.platform}:${input.clientId}:${sequence}`,
      nextAttemptAt: decision.execution === "API" ? input.now : null,
    },
    select: { id: true },
  });
  outcome.created = decision.create;
  outcome.createdExecution = decision.execution;
  await recordCommercialEventTx(tx, {
    tenantId: input.tenantId,
    space: input.space,
    type: "provider.operation_requested",
    message:
      input.def.manualInstructions[decision.create] &&
      decision.execution === "MANUAL"
        ? input.def.manualInstructions[decision.create]!
        : `Operação ${decision.create} solicitada ao provider (${decision.execution}).`,
    dealId: input.dealId ?? undefined,
    metadata: {
      kind: decision.create,
      platform: input.platform,
      executionMode: decision.execution,
      operationId: created.id,
      sequence,
    },
  });
  return outcome;
}

/**
 * Vincula a conta que acabou de ser criada no provider (PROVISION aplicado,
 * por API ou pelo operador): cria/revive o `ClientIntegration` e grava o
 * `ClientIntegrationLinkEvent` — tudo na transação de quem chama. Reaplicar a
 * mesma conta é idempotente (não duplica vínculo nem evento). Conta diferente
 * da que estava viva fecha a antiga (UNLINKED) antes de abrir a nova (LINKED).
 *
 * Toma o lock da conta: dois clientes não ficam com o mesmo id; o segundo
 * recebe 409. Tem de ser chamada DEPOIS do lock cliente+provider.
 */
export async function bindProvisionedAccount(
  tx: Prisma.TransactionClient,
  input: ProviderScope & {
    externalRef: string;
    appliedAt: Date;
    /** Quem vinculou; `null` = executor automático. */
    actorId: string | null;
  },
): Promise<{ integrationId: string }> {
  const { tenantId, space, clientId, platform, externalRef } = input;
  await acquireProviderAccountLock(tx, input, externalRef);

  const taken = await tx.clientIntegration.findFirst({
    where: {
      tenantId,
      space,
      platform,
      externalId: externalRef,
      deletedAt: null,
      NOT: { clientId },
    },
    select: { id: true },
  });
  const pendingElsewhere = await tx.providerOperation.findFirst({
    where: {
      tenantId,
      space,
      platform,
      externalRef,
      status: "PENDING",
      NOT: { clientId },
    },
    select: { id: true },
  });
  if (taken || pendingElsewhere) {
    throw new ConflictError("Esta conta já está vinculada a outro cliente.");
  }

  const existing = await tx.clientIntegration.findUnique({
    where: { clientId_platform: { clientId, platform } },
    select: { id: true, externalId: true, deletedAt: true },
  });
  if (
    existing &&
    existing.deletedAt === null &&
    existing.externalId === externalRef
  ) {
    return { integrationId: existing.id };
  }

  const integration = existing
    ? await tx.clientIntegration.update({
        where: { id: existing.id },
        data: {
          externalId: externalRef,
          status: "CONNECTED",
          deletedAt: null,
          lastError: null,
        },
        select: { id: true },
      })
    : await tx.clientIntegration.create({
        data: {
          tenantId,
          space,
          clientId,
          platform,
          externalId: externalRef,
          status: "CONNECTED",
          createdById: input.actorId,
        },
        select: { id: true },
      });
  if (existing && existing.deletedAt === null && existing.externalId) {
    await tx.clientIntegrationLinkEvent.create({
      data: {
        tenantId,
        space,
        clientId,
        platform,
        kind: "UNLINKED",
        externalId: existing.externalId,
        occurredAt: input.appliedAt,
        actorId: input.actorId,
      },
    });
  }
  await tx.clientIntegrationLinkEvent.create({
    data: {
      tenantId,
      space,
      clientId,
      platform,
      kind: "LINKED",
      externalId: externalRef,
      occurredAt: input.appliedAt,
      actorId: input.actorId,
    },
  });
  return { integrationId: integration.id };
}
