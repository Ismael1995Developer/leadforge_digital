/**
 * Operação manual das ações Bolten (PR 4B.2): listar o que está pendente e o
 * histórico, e confirmar que o operador executou a ação na Área do Parceiro.
 *
 * NADA aqui chama a Bolten — a LeadForge só registra o que o operador fez lá.
 *
 * A confirmação NÃO confia na linha que a tela mostrou. Sob os mesmos locks da
 * sync (Deal → cliente → projeto) ela relê a ação, o vínculo e os FATOS do
 * ciclo de vida e roda de novo a decisão de `status.ts`. Se a ação deixou de
 * ser necessária, quem a cancela é a própria sync (`syncBoltenAction`, na mesma
 * transação) e a confirmação é recusada com 409 — nunca vira APPLIED uma ação
 * velha, porque ela alimenta o período OFF do custo real (4D.2).
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from "@backend/lib/api-errors";
import { recordActivity } from "@backend/lib/auditoria/repository";
import { BILLING_SPACES } from "@backend/lib/cobranca/repository";
import { recordCommercialEventTx } from "@backend/lib/comercial/eventos";
import {
  LIFECYCLE_TENANT_ID,
  lifecycleDealsByClient,
  loadLifecycleFacts,
  operationTimeZone,
  resolveLifecyclePipeline,
} from "@backend/lib/ciclo-vida/repository";
import type { CustomerLifecycleState } from "@backend/lib/ciclo-vida/types";
import { acquireStageTransitionLock } from "@backend/lib/crm/stage-lock";
import {
  legacyQueueModeOf,
  type LegacyQueueMode,
} from "@backend/lib/provedores/legacy-queue";
import { BOLTEN_PROVIDER_DEFINITION } from "@backend/lib/provedores/registry";
import { isSpaceId } from "@backend/lib/spaces/config";
import { boltenProjectActionsEnabled } from "./flag";
import {
  acquireBoltenClientLock,
  BOLTEN_ACTION_MESSAGE,
  latestAppliedAtOfProject,
  lockLinkedProject,
  planForLink,
  syncBoltenAction,
  type BoltenActionScope,
} from "./repository";
import type {
  BoltenActionCancelReason,
  BoltenProjectActionKind,
} from "./status";
import {
  BOLTEN_APPLIED_AT_FLOOR,
  BOLTEN_APPLIED_AT_SKEW_MS,
} from "./validation";

export const BOLTEN_ACTIONS_PAGE_SIZE = 20;

export type BoltenActionStatusValue = "PENDING" | "APPLIED" | "CANCELLED";

export interface BoltenActionView {
  id: string;
  clientId: string;
  clientName: string;
  /** Nome do projeto vinculado hoje, quando ainda é o mesmo da ação. */
  projectName: string | null;
  externalProjectId: string;
  action: BoltenProjectActionKind;
  status: BoltenActionStatusValue;
  /** Estado do ciclo de vida que tornou a ação necessária. */
  reason: string;
  requestedAt: string;
  appliedAt: string | null;
  confirmedAt: string | null;
  confirmedByName: string | null;
  cancelledAt: string | null;
  cancelReason: BoltenActionCancelReason | null;
  note: string | null;
}

export interface BoltenActionList {
  /** A criação automática está ligada neste ambiente? */
  enabled: boolean;
  /**
   * Quem manda na fila do Bolten (`BOLTEN_QUEUE`). Em `framework` esta tela é
   * só histórico: a operação está em Configurações → Provedores (5B.1.3).
   */
  queueMode: LegacyQueueMode;
  view: "pending" | "history";
  items: BoltenActionView[];
  page: number;
  pageSize: number;
  total: number;
  pendingTotal: number;
  historyTotal: number;
}

export interface BoltenActionsScope {
  tenantId: string;
  space: string;
}

const ROW_SELECT = {
  id: true,
  clientId: true,
  externalProjectId: true,
  action: true,
  status: true,
  reason: true,
  requestedAt: true,
  appliedAt: true,
  confirmedAt: true,
  confirmedById: true,
  cancelledAt: true,
  cancelReason: true,
  note: true,
} as const;

const ROW_SELECT_FULL = { ...ROW_SELECT, dealId: true } as const;

type Row = Prisma.BoltenProjectActionGetPayload<{ select: typeof ROW_SELECT }>;

async function toViews(
  scope: BoltenActionsScope,
  rows: Row[],
): Promise<BoltenActionView[]> {
  if (rows.length === 0) return [];
  const clientIds = [...new Set(rows.map((r) => r.clientId))];
  const userIds = [
    ...new Set(rows.flatMap((r) => (r.confirmedById ? [r.confirmedById] : []))),
  ];
  const [clients, integrations, users] = await Promise.all([
    prisma.client.findMany({
      where: {
        id: { in: clientIds },
        tenantId: scope.tenantId,
        space: scope.space,
      },
      select: { id: true, companyName: true },
    }),
    prisma.clientIntegration.findMany({
      where: {
        tenantId: scope.tenantId,
        space: scope.space,
        clientId: { in: clientIds },
        platform: "BOLTEN",
        deletedAt: null,
      },
      select: { clientId: true, externalId: true, externalName: true },
    }),
    userIds.length
      ? prisma.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, name: true },
        })
      : Promise.resolve([]),
  ]);
  const clientName = new Map(clients.map((c) => [c.id, c.companyName]));
  const integrationByClient = new Map(integrations.map((i) => [i.clientId, i]));
  const userName = new Map(users.map((u) => [u.id, u.name]));

  return rows.map((row) => {
    const integration = integrationByClient.get(row.clientId);
    return {
      id: row.id,
      clientId: row.clientId,
      clientName: clientName.get(row.clientId) ?? "Cliente",
      projectName:
        integration && integration.externalId === row.externalProjectId
          ? integration.externalName
          : null,
      externalProjectId: row.externalProjectId,
      action: row.action,
      status: row.status,
      reason: row.reason,
      requestedAt: row.requestedAt.toISOString(),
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
export async function listBoltenActions(
  scope: BoltenActionsScope,
  options: { view: "pending" | "history"; page: number },
): Promise<BoltenActionList> {
  const base = { tenantId: scope.tenantId, space: scope.space } as const;
  const pendingWhere = { ...base, status: "PENDING" as const };
  const historyWhere = {
    ...base,
    status: { in: ["APPLIED", "CANCELLED"] as ("APPLIED" | "CANCELLED")[] },
  };
  const page = Math.max(1, options.page);
  const isPending = options.view === "pending";

  const [pendingTotal, historyTotal, rows] = await Promise.all([
    prisma.boltenProjectAction.count({ where: pendingWhere }),
    prisma.boltenProjectAction.count({ where: historyWhere }),
    prisma.boltenProjectAction.findMany({
      where: isPending ? pendingWhere : historyWhere,
      orderBy: isPending
        ? [{ requestedAt: "asc" }, { id: "asc" }]
        : [{ updatedAt: "desc" }, { id: "asc" }],
      skip: (page - 1) * BOLTEN_ACTIONS_PAGE_SIZE,
      take: BOLTEN_ACTIONS_PAGE_SIZE,
      select: ROW_SELECT,
    }),
  ]);

  const queueMode = legacyQueueModeOf(BOLTEN_PROVIDER_DEFINITION);
  return {
    enabled: boltenProjectActionsEnabled() && queueMode !== "framework",
    queueMode,
    view: options.view,
    items: await toViews(scope, rows),
    page,
    pageSize: BOLTEN_ACTIONS_PAGE_SIZE,
    total: isPending ? pendingTotal : historyTotal,
    pendingTotal,
    historyTotal,
  };
}

export interface ConfirmBoltenActionResult {
  action: BoltenActionView;
  /** `true` quando a ação já estava APPLIED — nada foi gravado de novo. */
  alreadyApplied: boolean;
}

const STALE_MESSAGE = "Esta ação não é mais necessária. Atualize a lista.";

type TxOutcome =
  | { kind: "applied" | "already"; rowId: string; dealId: string }
  | { kind: "stale" }
  | { kind: "cancelled" };

/**
 * Confirma que o operador executou a ação na Bolten.
 *
 * - `appliedAt` = quando ele fez de verdade (pode ser retroativo, nunca
 *   futuro); `confirmedAt` = agora.
 * - Idempotente: segunda confirmação devolve o estado atual, sem novo evento.
 * - Stale: a sync cancela na mesma transação e a chamada lança 409.
 */
export async function confirmBoltenAction(input: {
  tenantId: string;
  space: string;
  actionId: string;
  userId: string;
  actorName?: string | null;
  appliedAt?: Date;
  note: string | null;
  now?: Date;
}): Promise<ConfirmBoltenActionResult> {
  const now = input.now ?? new Date();
  const appliedAt = input.appliedAt ?? now;
  if (appliedAt.getTime() > now.getTime() + BOLTEN_APPLIED_AT_SKEW_MS) {
    throw new BadRequestError("A data da execução não pode ser futura.");
  }
  if (appliedAt.getTime() < BOLTEN_APPLIED_AT_FLOOR.getTime()) {
    throw new BadRequestError("A data da execução é anterior a 2020.");
  }
  // Relógio do navegador adiantado por segundos: grava no máximo "agora".
  const effectiveAppliedAt =
    appliedAt.getTime() > now.getTime() ? now : appliedAt;

  const scope = { tenantId: input.tenantId, space: input.space };
  const head = await prisma.boltenProjectAction.findFirst({
    where: { id: input.actionId, ...scope },
    select: { clientId: true, dealId: true },
  });
  if (!head) throw new NotFoundError("Ação Bolten não encontrada.");

  // Depois do cutover (`BOLTEN_QUEUE=framework`) a fila legada é histórico: a
  // operação acontece na tela de Provedores, sobre a fila genérica.
  if (legacyQueueModeOf(BOLTEN_PROVIDER_DEFINITION) === "framework") {
    throw new ConflictError(
      "A fila do Bolten agora é operada em Configurações → Provedores. Esta lista é só histórico.",
    );
  }

  // Enquanto a trava de implantação está desligada nenhuma sync roda, então
  // não há como revalidar com segurança: a tela fica em modo de prévia.
  if (!boltenProjectActionsEnabled()) {
    throw new ConflictError("As ações Bolten ainda estão em modo de prévia.");
  }

  // Negócio ATUAL do cliente no ciclo — o da ação pode ter sido substituído.
  const currentDealId = await currentLifecycleDealId(scope, head.clientId);
  const dealIds = [...new Set([currentDealId, head.dealId])]
    .filter((id): id is string => Boolean(id))
    .sort();

  const clientScope: BoltenActionScope = { ...scope, clientId: head.clientId };
  const pipeline =
    currentDealId && isSpaceId(scope.space)
      ? await resolveLifecyclePipeline(scope.space)
      : null;
  const timeZone = pipeline ? await operationTimeZone() : "UTC";

  const outcome = await prisma.$transaction(
    async (tx): Promise<TxOutcome> => {
      // Ordem dos locks, a mesma de `syncBoltenAction`: Deal → cliente → projeto.
      for (const dealId of dealIds) {
        await acquireStageTransitionLock(
          tx,
          scope.tenantId,
          scope.space,
          dealId,
        );
      }
      await acquireBoltenClientLock(tx, clientScope);
      const link = await lockLinkedProject(tx, clientScope);

      // Relida SOB os locks: outra confirmação ou a sync pode ter mexido.
      const row = await tx.boltenProjectAction.findFirst({
        where: { id: input.actionId, ...scope },
        select: ROW_SELECT_FULL,
      });
      if (!row) throw new NotFoundError("Ação Bolten não encontrada.");
      if (row.status === "APPLIED") {
        return { kind: "already", rowId: row.id, dealId: row.dealId };
      }
      if (row.status === "CANCELLED") return { kind: "cancelled" };

      let derived: CustomerLifecycleState | null = null;
      if (pipeline && currentDealId && isSpaceId(scope.space)) {
        const facts = await loadLifecycleFacts(
          tx,
          { ...scope, space: scope.space, now, timeZone, pipeline },
          currentDealId,
        );
        derived = facts?.derived ?? null;
      }

      const plan = await planForLink(tx, clientScope, link, derived);
      const stillNeeded =
        plan.pending?.id === row.id &&
        plan.decision.cancel === null &&
        link?.externalProjectId === row.externalProjectId;
      if (!stillNeeded) {
        // A sync cancela o que ficou velho (e abre a ação certa, se houver).
        await syncBoltenAction(tx, {
          ...clientScope,
          dealId: currentDealId ?? row.dealId,
          lifecycleState: derived,
          now,
        });
        return { kind: "stale" };
      }

      // A reativação só vale depois da desativação: appliedAt retroativo não
      // pode embaralhar a linha do tempo do projeto (períodos OFF do 4D.2) —
      // nas DUAS filas (depois de um rollback do cutover, a genérica também
      // tem ações aplicadas deste projeto).
      const previousAt = await latestAppliedAtOfProject(
        tx,
        scope,
        row.externalProjectId,
      );
      if (previousAt && effectiveAppliedAt.getTime() < previousAt.getTime()) {
        throw new BadRequestError(
          "A data não pode ser anterior à última ação confirmada deste projeto.",
        );
      }

      const updated = await tx.boltenProjectAction.updateMany({
        where: { id: row.id, status: "PENDING" },
        data: {
          status: "APPLIED",
          appliedAt: effectiveAppliedAt,
          confirmedAt: now,
          confirmedById: input.userId,
          note: input.note,
        },
      });
      // Sob o lock do cliente isso não acontece; se acontecer, não há o que
      // afirmar — pede para recarregar em vez de duplicar o evento.
      if (updated.count !== 1) return { kind: "stale" };

      await recordCommercialEventTx(tx, {
        tenantId: scope.tenantId,
        space: scope.space,
        type: "lifecycle.bolten_action_applied",
        message: `${BOLTEN_ACTION_MESSAGE[row.action]} — confirmada pelo operador.`,
        dealId: row.dealId,
        userId: input.userId,
        metadata: {
          action: row.action,
          actionId: row.id,
          appliedAt: effectiveAppliedAt.toISOString(),
        },
      });
      return { kind: "applied", rowId: row.id, dealId: row.dealId };
    },
    { timeout: 20_000 },
  );

  if (outcome.kind === "stale" || outcome.kind === "cancelled") {
    throw new ConflictError(STALE_MESSAGE);
  }

  const fresh = await prisma.boltenProjectAction.findFirstOrThrow({
    where: { id: outcome.rowId, ...scope },
    select: ROW_SELECT,
  });
  const [view] = await toViews(scope, [fresh]);

  if (outcome.kind === "applied") {
    // Nunca derruba a confirmação (engole a própria falha). Sem `note`, sem
    // identificador externo: só o necessário para saber quem fez o quê.
    await recordActivity({
      tenantId: scope.tenantId,
      userId: input.userId,
      actorName: input.actorName ?? null,
      space: scope.space,
      type: "BOLTEN_ACTION_CONFIRMED",
      module: "configuracoes",
      entity: "BoltenProjectAction",
      entityId: fresh.id,
      changes: [
        { field: "action", from: null, to: fresh.action },
        { field: "status", from: "PENDING", to: "APPLIED" },
        {
          field: "appliedAt",
          from: null,
          to: effectiveAppliedAt.toISOString(),
        },
        { field: "clientId", from: null, to: fresh.clientId },
      ],
    });
  }

  return { action: view, alreadyApplied: outcome.kind === "already" };
}

/** Negócio do ciclo de vida do cliente hoje, ou `null` fora do ciclo. */
async function currentLifecycleDealId(
  scope: BoltenActionsScope,
  clientId: string,
): Promise<string | null> {
  if (scope.tenantId !== LIFECYCLE_TENANT_ID) return null;
  if (!isSpaceId(scope.space) || !BILLING_SPACES.includes(scope.space)) {
    return null;
  }
  const pipeline = await resolveLifecyclePipeline(scope.space);
  if (!pipeline) return null;
  const [ref] = await lifecycleDealsByClient(scope.space, pipeline, clientId);
  return ref?.dealId ?? null;
}
