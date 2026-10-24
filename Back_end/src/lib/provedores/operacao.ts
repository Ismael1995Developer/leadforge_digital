/**
 * Operação manual do Provider Framework (PR 5A.6): listar o que está
 * pendente e o histórico, confirmar que o operador executou a operação no
 * provider e resolver resultado incerto.
 *
 * NADA aqui chama o provider — a LeadForge só registra o que o operador fez.
 *
 * A confirmação NÃO confia na linha que a tela mostrou. Sob os mesmos locks da
 * sync (cliente+provider → conta) ela relê a operação, o vínculo e os FATOS do
 * ciclo de vida (`loadLifecycleFacts`) e roda de novo a decisão de `status.ts`.
 * Se a operação deixou de ser necessária, quem a cancela é a própria sync
 * (na mesma transação) e a chamada responde 409 — nunca vira APPLIED uma
 * operação velha, porque ela alimenta o estado aplicado e o custo (5B.2).
 *
 * `PROVISION` manual: o admin informa o id da conta que criou no provider
 * (validado pelo `pattern` do registry e único no tenant+espaço) e, na MESMA
 * transação, nascem/revivem o `ClientIntegration` e o `ClientIntegrationLinkEvent`.
 */

import type { IntegrationPlatform, Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from "@backend/lib/api-errors";
import { recordActivity } from "@backend/lib/auditoria/repository";
import { recordCommercialEventTx } from "@backend/lib/comercial/eventos";
import { loadWantedProviderKeys } from "./client-providers";
import {
  lifecycleStateOf,
  resolveClientLifecycle,
  type ClientLifecycleContext,
} from "./lifecycle-facts";
import { providerOperationsEnabledFor } from "./flag";
import { frameworkGoverns } from "./legacy-queue";
import { currentProviderRegistry } from "./registry";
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
  PROVIDER_APPLIED_AT_FLOOR,
  PROVIDER_APPLIED_AT_SKEW_MS,
  PROVIDER_EXTERNAL_REF_BASE,
} from "./validation";

export const PROVIDER_OPERATIONS_PAGE_SIZE = 20;

export interface ProviderOperationsScope {
  tenantId: string;
  space: string;
}

export interface ProviderOperationView {
  id: string;
  clientId: string;
  clientName: string;
  platform: string;
  /** Nome INTERNO do provider (a tela é do admin; o cliente nunca vê). */
  providerName: string;
  kind: ProviderOperationKind;
  executionMode: "API" | "MANUAL";
  /** Quem executa agora: operação API escalada vira MANUAL. */
  effectiveExecution: "API" | "MANUAL";
  status: "PENDING" | "APPLIED" | "CANCELLED";
  reason: string;
  /** Instrução ao operador, do registry. */
  instruction: string | null;
  requestedAt: string;
  attempts: number;
  nextAttemptAt: string | null;
  lastErrorCode: string | null;
  outcomeUnknown: boolean;
  escalated: boolean;
  inProgress: boolean;
  /** Id da conta no provider — a tela é admin-only; nunca vai a log. */
  externalRef: string | null;
  appliedAt: string | null;
  confirmedAt: string | null;
  confirmedByName: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  note: string | null;
}

export interface ProviderOperationList {
  /** A plataforma está na trava? (Nenhuma ligada = tudo em modo de prévia.) */
  enabledPlatforms: string[];
  view: "pending" | "history";
  items: ProviderOperationView[];
  page: number;
  pageSize: number;
  total: number;
  pendingTotal: number;
  historyTotal: number;
}

type Row = Prisma.ProviderOperationGetPayload<object>;

async function toViews(
  scope: ProviderOperationsScope,
  rows: Row[],
  now: Date,
): Promise<ProviderOperationView[]> {
  if (rows.length === 0) return [];
  const clientIds = [...new Set(rows.map((r) => r.clientId))];
  const userIds = [
    ...new Set(rows.flatMap((r) => (r.confirmedById ? [r.confirmedById] : []))),
  ];
  const [clients, users] = await Promise.all([
    prisma.client.findMany({
      where: {
        id: { in: clientIds },
        tenantId: scope.tenantId,
        space: scope.space,
      },
      select: { id: true, companyName: true },
    }),
    userIds.length
      ? prisma.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, name: true },
        })
      : Promise.resolve([]),
  ]);
  const clientName = new Map(clients.map((c) => [c.id, c.companyName]));
  const userName = new Map(users.map((u) => [u.id, u.name]));
  const registry = currentProviderRegistry();

  return rows.map((row) => {
    const def = registry.get(row.platform);
    const escalated = row.escalatedAt !== null;
    return {
      id: row.id,
      clientId: row.clientId,
      clientName: clientName.get(row.clientId) ?? "Cliente",
      platform: row.platform,
      providerName: def?.displayName ?? row.platform,
      kind: row.kind,
      executionMode: row.executionMode,
      effectiveExecution:
        row.executionMode === "API" && !escalated ? "API" : "MANUAL",
      status: row.status,
      reason: row.reason,
      instruction: def?.manualInstructions[row.kind] ?? null,
      requestedAt: row.requestedAt.toISOString(),
      attempts: row.attempts,
      nextAttemptAt: row.nextAttemptAt?.toISOString() ?? null,
      lastErrorCode: row.lastErrorCode,
      outcomeUnknown: row.outcomeUnknown,
      escalated,
      inProgress: row.leaseUntil !== null && row.leaseUntil > now,
      externalRef: row.externalRef,
      appliedAt: row.appliedAt?.toISOString() ?? null,
      confirmedAt: row.confirmedAt?.toISOString() ?? null,
      confirmedByName: row.confirmedById
        ? (userName.get(row.confirmedById) ?? null)
        : null,
      cancelledAt: row.cancelledAt?.toISOString() ?? null,
      cancelReason: row.cancelReason,
      note: row.note,
    };
  });
}

/** Lista paginada de PENDENTES ou do HISTÓRICO (APPLIED + CANCELLED). */
export async function listProviderOperations(
  scope: ProviderOperationsScope,
  options: {
    view: "pending" | "history";
    page: number;
    platform?: IntegrationPlatform;
    now?: Date;
  },
): Promise<ProviderOperationList> {
  // Provider com fila própria fora do modo `framework` (Bolten em legacy ou
  // shadow): as linhas dele aqui são CÓPIAS da fila legada, operadas lá.
  const hidden = currentProviderRegistry()
    .list()
    .filter((def) => def.legacyQueue && !frameworkGoverns(def))
    .map((def) => def.key as IntegrationPlatform);
  const platformFilter: Prisma.ProviderOperationWhereInput = {
    AND: [
      ...(options.platform ? [{ platform: options.platform }] : []),
      ...(hidden.length > 0 ? [{ platform: { notIn: hidden } }] : []),
    ],
  };
  const base = {
    tenantId: scope.tenantId,
    space: scope.space,
    ...platformFilter,
  } as const;
  const pendingWhere = { ...base, status: "PENDING" as const };
  const historyWhere = {
    ...base,
    status: { in: ["APPLIED", "CANCELLED"] as ("APPLIED" | "CANCELLED")[] },
  };
  const page = Math.max(1, options.page);
  const isPending = options.view === "pending";

  const [pendingTotal, historyTotal, rows] = await Promise.all([
    prisma.providerOperation.count({ where: pendingWhere }),
    prisma.providerOperation.count({ where: historyWhere }),
    prisma.providerOperation.findMany({
      where: isPending ? pendingWhere : historyWhere,
      orderBy: isPending
        ? [{ requestedAt: "asc" }, { id: "asc" }]
        : [{ updatedAt: "desc" }, { id: "asc" }],
      skip: (page - 1) * PROVIDER_OPERATIONS_PAGE_SIZE,
      take: PROVIDER_OPERATIONS_PAGE_SIZE,
    }),
  ]);

  return {
    enabledPlatforms: currentProviderRegistry()
      .list()
      .filter(
        (def) => providerOperationsEnabledFor(def.key) && frameworkGoverns(def),
      )
      .map((def) => def.key),
    view: options.view,
    items: await toViews(scope, rows, options.now ?? new Date()),
    page,
    pageSize: PROVIDER_OPERATIONS_PAGE_SIZE,
    total: isPending ? pendingTotal : historyTotal,
    pendingTotal,
    historyTotal,
  };
}

// ---------------------------------------------------------------------------
// Confirmar / resolver
// ---------------------------------------------------------------------------

const STALE_MESSAGE = "Esta operação não é mais necessária. Atualize a lista.";

export interface ProviderOperationResult {
  operation: ProviderOperationView;
  /** `true` quando já estava resolvida — nada foi gravado de novo. */
  alreadyApplied: boolean;
}

type TxOutcome =
  | { kind: "applied" | "already" | "cleared"; rowId: string }
  | { kind: "stale" };

interface CommonInput {
  tenantId: string;
  space: string;
  operationId: string;
  userId: string;
  actorName?: string | null;
  appliedAt?: Date;
  note: string | null;
  externalRef?: string;
  now?: Date;
}

function effectiveAppliedAt(input: { appliedAt?: Date }, now: Date): Date {
  const appliedAt = input.appliedAt ?? now;
  if (appliedAt.getTime() > now.getTime() + PROVIDER_APPLIED_AT_SKEW_MS) {
    throw new BadRequestError("A data da execução não pode ser futura.");
  }
  if (appliedAt.getTime() < PROVIDER_APPLIED_AT_FLOOR.getTime()) {
    throw new BadRequestError("A data da execução é anterior a 2020.");
  }
  // Relógio do navegador adiantado por segundos: grava no máximo "agora".
  return appliedAt.getTime() > now.getTime() ? now : appliedAt;
}

function requireFrameworkProvider(platform: string): ProviderDefinition {
  const def = currentProviderRegistry().get(platform);
  if (!def || !frameworkGoverns(def)) {
    throw new ConflictError(
      def?.legacyQueue
        ? `Este provider ainda é operado pela fila própria. ${def.legacyQueue.hint}`
        : "Este provider não usa a fila do framework.",
    );
  }
  // Enquanto a plataforma não está na trava nenhuma sync roda, então não há
  // como revalidar com segurança: a tela fica em modo de prévia.
  if (!providerOperationsEnabledFor(def.key)) {
    throw new ConflictError(
      "As operações deste provider ainda estão em modo de prévia.",
    );
  }
  return def;
}

interface Prelude {
  def: ProviderDefinition;
  scope: ProviderScope;
  lifecycle: ClientLifecycleContext;
}

async function prelude(
  base: ProviderOperationsScope,
  operationId: string,
): Promise<Prelude> {
  const head = await prisma.providerOperation.findFirst({
    where: { id: operationId, ...base },
    select: { clientId: true, platform: true },
  });
  if (!head) throw new NotFoundError("Operação não encontrada.");
  const def = requireFrameworkProvider(head.platform);
  return {
    def,
    scope: { ...base, clientId: head.clientId, platform: head.platform },
    lifecycle: await resolveClientLifecycle(base, head.clientId),
  };
}

/** Valida o id digitado à mão pelo admin: formato base + `pattern` do registry. */
function validateExternalRef(def: ProviderDefinition, raw: string): string {
  const ref = raw.trim();
  if (!PROVIDER_EXTERNAL_REF_BASE.test(ref)) {
    throw new BadRequestError("Id da conta com formato inválido.");
  }
  if (def.externalRef && !def.externalRef.pattern.test(ref)) {
    throw new BadRequestError(`${def.externalRef.label}: formato inválido.`);
  }
  return ref;
}

/**
 * Grava a operação como APPLIED (e o vínculo, num PROVISION). Roda SOB os
 * locks e depois da checagem de staleness. Lança 400/409 — a transação inteira
 * volta, então vínculo e evento nunca ficam pela metade.
 */
async function applyLocked(
  tx: Prisma.TransactionClient,
  a: {
    row: Row;
    def: ProviderDefinition;
    input: CommonInput;
    now: Date;
    appliedAt: Date;
  },
): Promise<void> {
  const { row, def, input, now, appliedAt } = a;
  const scope = {
    tenantId: input.tenantId,
    space: input.space,
    platform: row.platform,
  };
  let externalRef = row.externalRef;

  if (row.kind === "PROVISION") {
    if (!input.externalRef) {
      throw new BadRequestError(
        "Informe o id da conta criada no provider para confirmar a criação.",
      );
    }
    externalRef = validateExternalRef(def, input.externalRef);
    const bound = await bindProvisionedAccount(tx, {
      ...scope,
      clientId: row.clientId,
      externalRef,
      appliedAt,
      actorId: input.userId,
    });
    await tx.providerOperation.updateMany({
      where: { id: row.id },
      data: { integrationId: bound.integrationId },
    });
  } else {
    if (input.externalRef) {
      throw new BadRequestError(
        "O id da conta só é informado na criação (PROVISION).",
      );
    }
    // A linha do tempo da conta não pode ser embaralhada por data retroativa
    // (os períodos desligados alimentam o custo real).
    const previous = await tx.providerOperation.findFirst({
      where: {
        tenantId: input.tenantId,
        space: input.space,
        platform: row.platform,
        externalRef: row.externalRef,
        status: "APPLIED",
        appliedAt: { not: null },
      },
      orderBy: { appliedAt: "desc" },
      select: { appliedAt: true },
    });
    if (
      previous?.appliedAt &&
      appliedAt.getTime() < previous.appliedAt.getTime()
    ) {
      throw new BadRequestError(
        "A data não pode ser anterior à última operação confirmada desta conta.",
      );
    }
  }

  const updated = await tx.providerOperation.updateMany({
    where: { id: row.id, status: "PENDING" },
    data: {
      status: "APPLIED",
      appliedAt,
      confirmedAt: now,
      confirmedById: input.userId,
      note: input.note,
      externalRef,
      outcomeUnknown: false,
      leaseUntil: null,
      nextAttemptAt: null,
      lastErrorCode: null,
    },
  });
  // Sob o lock isso não acontece; se acontecer, não há o que afirmar.
  if (updated.count !== 1) throw new ConflictError(STALE_MESSAGE);

  await recordCommercialEventTx(tx, {
    tenantId: input.tenantId,
    space: input.space,
    type: "provider.operation_applied",
    message:
      def.manualInstructions[row.kind] !== undefined
        ? `${def.manualInstructions[row.kind]} — confirmada pelo operador.`
        : `Operação ${row.kind} confirmada pelo operador.`,
    dealId: row.dealId ?? undefined,
    userId: input.userId,
    metadata: {
      kind: row.kind,
      platform: row.platform,
      operationId: row.id,
      executionMode: "MANUAL",
      appliedAt: appliedAt.toISOString(),
    },
  });
}

async function finish(
  scope: ProviderOperationsScope,
  rowId: string,
  now: Date,
): Promise<ProviderOperationView> {
  const fresh = await prisma.providerOperation.findFirstOrThrow({
    where: { id: rowId, ...scope },
  });
  const [view] = await toViews(scope, [fresh], now);
  return view;
}

/**
 * Confirma que o operador executou a operação no provider.
 *
 * - `appliedAt` = quando ele fez de verdade (pode ser retroativo, nunca
 *   futuro); `confirmedAt` = agora.
 * - Idempotente: segunda confirmação devolve o estado atual, sem novo evento,
 *   sem novo vínculo.
 * - Stale: a sync cancela na mesma transação e a chamada lança 409.
 */
export async function confirmProviderOperation(
  input: CommonInput,
): Promise<ProviderOperationResult> {
  const now = input.now ?? new Date();
  const appliedAt = effectiveAppliedAt(input, now);
  const base = { tenantId: input.tenantId, space: input.space };
  const p = await prelude(base, input.operationId);

  const outcome = await prisma.$transaction(
    async (tx): Promise<TxOutcome> => {
      // Mesma ordem de `syncProviderOperation`: cliente+provider → conta.
      await acquireProviderClientLock(tx, p.scope);
      const binding = await lockBoundAccount(tx, p.scope);

      // Relida SOB os locks: outra confirmação, o executor ou a sync mexeram.
      const row = await tx.providerOperation.findFirst({
        where: { id: input.operationId, ...base },
      });
      if (!row) throw new NotFoundError("Operação não encontrada.");
      if (row.status === "APPLIED") return { kind: "already", rowId: row.id };
      if (row.status === "CANCELLED") return { kind: "stale" };

      if (row.executionMode === "API" && row.escalatedAt === null) {
        throw new ConflictError(
          "Esta operação é executada automaticamente pela LeadForge.",
        );
      }
      if (row.outcomeUnknown) {
        throw new ConflictError(
          "O resultado desta operação é incerto: use a resolução, não a confirmação.",
        );
      }
      if (row.leaseUntil !== null && row.leaseUntil > now) {
        throw new ConflictError("Esta operação está em execução. Aguarde.");
      }

      const lifecycle = await lifecycleStateOf(tx, p.lifecycle, now);
      const wanted = (
        await loadWantedProviderKeys(tx, p.scope, p.lifecycle.dealId)
      ).has(p.def.key);
      const plan = await planForBinding(tx, p.scope, binding, {
        def: p.def,
        lifecycleState: lifecycle,
        wanted,
      });
      const stillNeeded =
        plan.pending?.id === row.id && plan.decision.cancel === null;
      if (!stillNeeded) {
        // A sync cancela o que ficou velho (e abre a operação certa, se houver).
        await syncProviderOperation(tx, {
          ...p.scope,
          def: p.def,
          dealId: p.lifecycle.dealId ?? row.dealId,
          lifecycleState: lifecycle,
          wanted,
          now,
        });
        return { kind: "stale" };
      }

      await applyLocked(tx, { row, def: p.def, input, now, appliedAt });
      return { kind: "applied", rowId: row.id };
    },
    { timeout: 20_000 },
  );

  if (outcome.kind === "stale") throw new ConflictError(STALE_MESSAGE);

  const operation = await finish(base, outcome.rowId, now);
  if (outcome.kind === "applied") {
    // Nunca derruba a confirmação (engole a própria falha). Sem `note`, sem
    // id de conta: só o necessário para saber quem fez o quê.
    await recordActivity({
      tenantId: input.tenantId,
      userId: input.userId,
      actorName: input.actorName ?? null,
      space: input.space,
      type: "PROVIDER_OPERATION_CONFIRMED",
      module: "configuracoes",
      entity: "ProviderOperation",
      entityId: operation.id,
      changes: [
        { field: "platform", from: null, to: operation.platform },
        { field: "kind", from: null, to: operation.kind },
        { field: "status", from: "PENDING", to: "APPLIED" },
        { field: "appliedAt", from: null, to: appliedAt.toISOString() },
        { field: "clientId", from: null, to: operation.clientId },
      ],
    });
  }
  return { operation, alreadyApplied: outcome.kind === "already" };
}

/**
 * Resolve uma operação de RESULTADO INCERTO (`outcomeUnknown`): o operador
 * foi ver no provider se ela foi aplicada. Só há dois resultados — nunca um
 * status arbitrário:
 *
 *  - `APPLIED`: o provider aplicou. Registra o fato (sem checar staleness: o
 *    mundo já mudou) e converge a fila no mesmo ato — se o ciclo mudou nesse
 *    meio-tempo, a sync abre a operação que falta;
 *  - `NOT_APPLIED`: não aplicou. Limpa a incerteza e devolve a operação ao
 *    executor (API) ou à fila do operador (manual); se ficou velha, a próxima
 *    sync a cancela, porque agora ela é cancelável.
 */
export async function resolveProviderOperation(
  input: CommonInput & { resolution: "APPLIED" | "NOT_APPLIED" },
): Promise<ProviderOperationResult> {
  const now = input.now ?? new Date();
  const appliedAt = effectiveAppliedAt(input, now);
  const base = { tenantId: input.tenantId, space: input.space };
  const p = await prelude(base, input.operationId);

  const outcome = await prisma.$transaction(
    async (tx): Promise<TxOutcome> => {
      await acquireProviderClientLock(tx, p.scope);
      await lockBoundAccount(tx, p.scope);

      const row = await tx.providerOperation.findFirst({
        where: { id: input.operationId, ...base },
      });
      if (!row) throw new NotFoundError("Operação não encontrada.");
      if (row.status === "APPLIED") return { kind: "already", rowId: row.id };
      if (row.status === "CANCELLED" || !row.outcomeUnknown) {
        throw new ConflictError(
          "Esta operação não está com resultado incerto.",
        );
      }

      if (input.resolution === "NOT_APPLIED") {
        if (input.externalRef) {
          throw new BadRequestError(
            "O id da conta só é informado quando a operação foi aplicada.",
          );
        }
        await tx.providerOperation.update({
          where: { id: row.id },
          data: {
            outcomeUnknown: false,
            leaseUntil: null,
            lastErrorCode: null,
            note: input.note,
            nextAttemptAt:
              row.executionMode === "API" && row.escalatedAt === null
                ? now
                : null,
          },
        });
        return { kind: "cleared", rowId: row.id };
      }

      await applyLocked(tx, { row, def: p.def, input, now, appliedAt });
      // O mundo já mudou: converge a fila a partir dos fatos (pode abrir a
      // operação que o ciclo exige agora).
      const lifecycle = await lifecycleStateOf(tx, p.lifecycle, now);
      const wanted = (
        await loadWantedProviderKeys(tx, p.scope, p.lifecycle.dealId)
      ).has(p.def.key);
      await syncProviderOperation(tx, {
        ...p.scope,
        def: p.def,
        dealId: p.lifecycle.dealId ?? row.dealId,
        lifecycleState: lifecycle,
        wanted,
        now,
      });
      return { kind: "applied", rowId: row.id };
    },
    { timeout: 20_000 },
  );

  if (outcome.kind === "stale") throw new ConflictError(STALE_MESSAGE);

  const operation = await finish(base, outcome.rowId, now);
  if (outcome.kind === "applied" || outcome.kind === "cleared") {
    await recordActivity({
      tenantId: input.tenantId,
      userId: input.userId,
      actorName: input.actorName ?? null,
      space: input.space,
      type: "PROVIDER_OPERATION_RESOLVED",
      module: "configuracoes",
      entity: "ProviderOperation",
      entityId: operation.id,
      changes: [
        { field: "platform", from: null, to: operation.platform },
        { field: "kind", from: null, to: operation.kind },
        { field: "resolution", from: null, to: input.resolution },
        { field: "clientId", from: null, to: operation.clientId },
      ],
    });
  }
  return { operation, alreadyApplied: outcome.kind === "already" };
}
