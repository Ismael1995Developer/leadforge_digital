/**
 * Ações manuais no projeto Bolten do cliente (PR 4B.1) — leitura e gravação.
 *
 * `BoltenProjectAction` é a fonte de verdade OPERACIONAL: o que o operador
 * precisa fazer na Área do Parceiro da Bolten e o que já foi feito. A trilha
 * (`CommercialFlowEvent`) continua contando a história no negócio, um evento
 * por ação aberta ou cancelada. NADA aqui chama a Bolten.
 *
 * `syncBoltenAction` roda DENTRO da transação de `reconcileDealLifecycle`, em
 * todo reconcile (não só quando o estado muda). O plano (`planBoltenAction`) é
 * somente leitura e é o MESMO que a prévia de implantação usa; a decisão em si
 * é de `status.ts` (pura).
 *
 * Locks, sempre nesta ordem — quem confirmar uma ação (4B.2) tem de repetir:
 *  1. o do Deal (já tomado pelo reconcile);
 *  2. o do CLIENTE (`acquireBoltenClientLock`) — o do Deal não basta: um
 *     cliente pode ter dois negócios no ciclo, e a fila é do cliente;
 *  3. o do PROJETO (`acquireBoltenProjectLock`) — a ação é executada no
 *     projeto, e um projeto pode mudar de cliente: dois clientes nunca decidem
 *     sobre o mesmo projeto ao mesmo tempo.
 *
 * O banco é o árbitro final: no máximo uma PENDING por cliente e no máximo uma
 * PENDING por projeto (índices únicos parciais), e `dedupKey` único. A sync
 * resolve o conflito ANTES de gravar; se mesmo assim o banco recusar, é
 * anomalia e o erro sobe (nunca é engolido) — ver o savepoint do reconcile.
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { recordCommercialEventTx } from "@backend/lib/comercial/eventos";
import type { CustomerLifecycleState } from "@backend/lib/ciclo-vida/types";
import {
  acquireProviderClientLock,
  cancelPendingOperation,
} from "@backend/lib/provedores/repository";
import {
  buildBoltenOffPeriods,
  decideBoltenAction,
  desiredExternalState,
  staleForeignPendingReason,
  type BoltenActionCancelReason,
  type BoltenActionDecision,
  type BoltenLinkRef,
  type BoltenOffPeriod,
  type BoltenProjectActionKind,
} from "./status";

type Db = PrismaClient | Prisma.TransactionClient;

export interface BoltenActionScope {
  tenantId: string;
  space: string;
  clientId: string;
}

export const BOLTEN_ACTION_MESSAGE: Record<BoltenProjectActionKind, string> = {
  DEACTIVATE_PROJECT:
    "Desativar o projeto do cliente na Bolten (ação manual, Área do Parceiro).",
  REACTIVATE_PROJECT:
    "Reativar o projeto do cliente na Bolten (ação manual, Área do Parceiro).",
};

const CANCEL_MESSAGE: Record<BoltenActionCancelReason, string> = {
  SYSTEM_STALE:
    "Ação Bolten pendente cancelada: o ciclo de vida mudou e ela não é mais necessária.",
  LINK_REMOVED:
    "Ação Bolten pendente cancelada: o cliente não tem mais projeto vinculado.",
  PROJECT_CHANGED:
    "Ação Bolten pendente cancelada: o vínculo passou a apontar para outro projeto.",
};

/** Nota gravada na ação de OUTRO cliente cancelada porque o projeto mudou de dono. */
const PROJECT_MOVED_NOTE = "O projeto passou a ser de outro cliente.";

/**
 * Serializa a fila de ações de UM cliente. Mesmo mecanismo do lock do Deal
 * (`crm/stage-lock.ts`): advisory lock de transação, solto no commit/rollback.
 */
export async function acquireBoltenClientLock(
  tx: Prisma.TransactionClient,
  scope: BoltenActionScope,
): Promise<void> {
  const key = `bolten-project-action:${scope.tenantId}:${scope.space}:${scope.clientId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
}

/**
 * Serializa as decisões sobre UM projeto Bolten, no tenant + espaço. Sempre
 * DEPOIS do lock do cliente.
 */
export async function acquireBoltenProjectLock(
  tx: Prisma.TransactionClient,
  scope: Pick<BoltenActionScope, "tenantId" | "space">,
  externalProjectId: string,
): Promise<void> {
  const key = `bolten-project:${scope.tenantId}:${scope.space}:${externalProjectId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
}

/** Projeto vinculado AGORA ao cliente: vínculo vivo, com project_id. */
async function readLiveLink(
  db: Db,
  scope: BoltenActionScope,
): Promise<BoltenLinkRef | null> {
  const integration = await db.clientIntegration.findFirst({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      clientId: scope.clientId,
      platform: "BOLTEN",
      deletedAt: null,
      externalId: { not: null },
    },
    select: { id: true, externalId: true },
  });
  return integration?.externalId
    ? {
        integrationId: integration.id,
        externalProjectId: integration.externalId,
      }
    : null;
}

/**
 * Lê o vínculo do cliente e trava o projeto dele. Como o vínculo pode mudar
 * enquanto se espera o lock, ele é RELIDO depois: só segue quando o projeto
 * travado é o que o cliente tem de fato. Sem a releitura, um cliente que
 * acabou de perder o projeto ainda decidiria sobre ele.
 */
export async function lockLinkedProject(
  tx: Prisma.TransactionClient,
  scope: BoltenActionScope,
): Promise<BoltenLinkRef | null> {
  let link = await readLiveLink(tx, scope);
  for (let attempt = 0; link && attempt < 3; attempt += 1) {
    await acquireBoltenProjectLock(tx, scope, link.externalProjectId);
    const fresh = await readLiveLink(tx, scope);
    if (fresh?.externalProjectId === link.externalProjectId) return fresh;
    link = fresh;
  }
  if (link) {
    throw new Error(
      "O vínculo Bolten do cliente mudou repetidamente durante a sincronização.",
    );
  }
  return null;
}

export interface BoltenPendingRow {
  id: string;
  clientId: string;
  dealId: string;
  action: BoltenProjectActionKind;
  externalProjectId: string;
}

export interface BoltenActionPlan {
  /** Projeto vinculado agora. */
  link: BoltenLinkRef | null;
  /** Ação aberta DESTE cliente. */
  pending: BoltenPendingRow | null;
  /** Última ação confirmada do projeto vinculado agora. */
  lastApplied: BoltenProjectActionKind | null;
  /** O que fazer com a fila deste cliente. */
  decision: BoltenActionDecision;
  /**
   * Pendências de OUTROS clientes para o projeto que hoje é deste — velhas por
   * definição (um projeto pertence a um cliente só) e canceladas sempre, haja
   * ou não ação nova a abrir.
   */
  foreign: (BoltenPendingRow & { reason: BoltenActionCancelReason })[];
}

// ---------------------------------------------------------------------------
// As duas filas (5B.1): a legada e a genérica (`ProviderOperation`, BOLTEN)
// ---------------------------------------------------------------------------
//
// Até o cutover a fila genérica só tem CÓPIAS das ações daqui (mesma
// sequence, mesmas datas), e as leituras abaixo dão exatamente o resultado da
// legada. Depois de um ROLLBACK do cutover (`BOLTEN_QUEUE` de volta a
// `legacy`), ela pode ter operações que nasceram no framework — e a fila
// legada precisa enxergá-las para não pedir de novo o que já foi feito nem
// reutilizar uma sequence.

const BOLTEN_PLATFORM = "BOLTEN" as const;

/** Ordem do estado aplicado: confirmação mais recente (sem data = mais nova). */
function appliedOrder(row: { confirmedAt: Date | null; createdAt: Date }) {
  return [
    row.confirmedAt?.getTime() ?? Number.POSITIVE_INFINITY,
    row.createdAt.getTime(),
  ];
}

function isLater(
  a: { confirmedAt: Date | null; createdAt: Date },
  b: { confirmedAt: Date | null; createdAt: Date },
): boolean {
  const [ac, at] = appliedOrder(a);
  const [bc, bt] = appliedOrder(b);
  return ac > bc || (ac === bc && at > bt);
}

/** Última ação APLICADA do projeto nas duas filas (empate: a legada). */
export async function lastAppliedOfProject(
  db: Db,
  scope: Pick<BoltenActionScope, "tenantId" | "space">,
  externalProjectId: string,
): Promise<{ action: BoltenProjectActionKind } | null> {
  const order = [
    { confirmedAt: "desc" as const },
    { createdAt: "desc" as const },
  ];
  const [legacy, framework] = await Promise.all([
    db.boltenProjectAction.findFirst({
      where: {
        tenantId: scope.tenantId,
        space: scope.space,
        externalProjectId,
        status: "APPLIED",
      },
      orderBy: order,
      select: { action: true, confirmedAt: true, createdAt: true },
    }),
    db.providerOperation.findFirst({
      where: {
        tenantId: scope.tenantId,
        space: scope.space,
        platform: BOLTEN_PLATFORM,
        externalRef: externalProjectId,
        status: "APPLIED",
        kind: { in: ["SUSPEND", "REACTIVATE"] },
      },
      orderBy: order,
      select: { kind: true, confirmedAt: true, createdAt: true },
    }),
  ]);
  if (framework && (!legacy || isLater(framework, legacy))) {
    return {
      action:
        framework.kind === "SUSPEND"
          ? "DEACTIVATE_PROJECT"
          : "REACTIVATE_PROJECT",
    };
  }
  return legacy ? { action: legacy.action } : null;
}

/** `appliedAt` mais recente do projeto nas duas filas (linha do tempo do OFF). */
export async function latestAppliedAtOfProject(
  db: Db,
  scope: Pick<BoltenActionScope, "tenantId" | "space">,
  externalProjectId: string,
): Promise<Date | null> {
  const [legacy, framework] = await Promise.all([
    db.boltenProjectAction.aggregate({
      where: {
        tenantId: scope.tenantId,
        space: scope.space,
        externalProjectId,
        status: "APPLIED",
      },
      _max: { appliedAt: true },
    }),
    db.providerOperation.aggregate({
      where: {
        tenantId: scope.tenantId,
        space: scope.space,
        platform: BOLTEN_PLATFORM,
        externalRef: externalProjectId,
        status: "APPLIED",
      },
      _max: { appliedAt: true },
    }),
  ]);
  const dates = [legacy._max.appliedAt, framework._max.appliedAt].filter(
    (d): d is Date => d !== null,
  );
  return dates.length > 0
    ? new Date(Math.max(...dates.map((d) => d.getTime())))
    : null;
}

/** Próxima sequence do cliente, contínua nas duas filas (o `dedupKey` é o mesmo). */
async function nextBoltenSequence(
  tx: Prisma.TransactionClient,
  scope: BoltenActionScope,
): Promise<number> {
  const where = {
    tenantId: scope.tenantId,
    space: scope.space,
    clientId: scope.clientId,
  };
  const [legacy, framework] = await Promise.all([
    tx.boltenProjectAction.aggregate({ where, _max: { sequence: true } }),
    tx.providerOperation.aggregate({
      where: { ...where, platform: BOLTEN_PLATFORM },
      _max: { sequence: true },
    }),
  ]);
  return Math.max(legacy._max.sequence ?? 0, framework._max.sequence ?? 0) + 1;
}

/**
 * Depois de um rollback do cutover, a pendência que o framework deixou aberta
 * para este cliente não tem mais quem a opere (a tela genérica recusa o
 * Bolten fora do modo `framework`): o SISTEMA a cancela, e a fila legada
 * decide do zero. Cópias (que têm a ação legada de mesma sequence) nunca são
 * tocadas. Chamar sob os locks da sync legada; toma o do cliente+provider.
 */
async function cancelFrameworkPendingAfterRollback(
  tx: Prisma.TransactionClient,
  scope: BoltenActionScope,
  now: Date,
): Promise<number> {
  const pending = await tx.providerOperation.findMany({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      clientId: scope.clientId,
      platform: BOLTEN_PLATFORM,
      status: "PENDING",
    },
    select: {
      id: true,
      dealId: true,
      kind: true,
      platform: true,
      sequence: true,
    },
  });
  if (pending.length === 0) return 0;
  const copied = new Set(
    (
      await tx.boltenProjectAction.findMany({
        where: {
          tenantId: scope.tenantId,
          space: scope.space,
          clientId: scope.clientId,
          sequence: { in: pending.map((op) => op.sequence) },
        },
        select: { sequence: true },
      })
    ).map((row) => row.sequence),
  );
  let cancelled = 0;
  for (const op of pending) {
    if (copied.has(op.sequence)) continue;
    await acquireProviderClientLock(tx, {
      ...scope,
      platform: BOLTEN_PLATFORM,
    });
    const done = await cancelPendingOperation(tx, {
      tenantId: scope.tenantId,
      space: scope.space,
      operation: op,
      reason: "SYSTEM_STALE",
      note: "A fila do Bolten voltou para a legada (BOLTEN_QUEUE).",
      now,
    });
    if (done === "cancelled") cancelled += 1;
  }
  return cancelled;
}

/** Monta o plano para um vínculo já lido. Só SELECTs. */
export async function planForLink(
  db: Db,
  scope: BoltenActionScope,
  link: BoltenLinkRef | null,
  lifecycleState: CustomerLifecycleState | null,
): Promise<BoltenActionPlan> {
  const select = {
    id: true,
    clientId: true,
    dealId: true,
    action: true,
    externalProjectId: true,
  } as const;

  const pending = await db.boltenProjectAction.findFirst({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      clientId: scope.clientId,
      status: "PENDING",
    },
    select,
  });

  // Do PROJETO, não do cliente: é o projeto que está ligado ou desligado lá.
  // A ordem é a da confirmação — só existe ação nova depois de a anterior ser
  // resolvida, então a mais recente confirmada é o estado atual.
  const lastApplied = link
    ? await lastAppliedOfProject(db, scope, link.externalProjectId)
    : null;

  const foreignRows = link
    ? await db.boltenProjectAction.findMany({
        where: {
          tenantId: scope.tenantId,
          space: scope.space,
          externalProjectId: link.externalProjectId,
          status: "PENDING",
          NOT: { clientId: scope.clientId },
        },
        select,
      })
    : [];
  const foreign: BoltenActionPlan["foreign"] = [];
  for (const row of foreignRows) {
    const formerOwnerLink = await readLiveLink(db, {
      tenantId: scope.tenantId,
      space: scope.space,
      clientId: row.clientId,
    });
    foreign.push({
      ...row,
      reason: staleForeignPendingReason(formerOwnerLink !== null),
    });
  }

  const decision = decideBoltenAction({
    desired: desiredExternalState(lifecycleState),
    link,
    lastApplied: lastApplied?.action ?? null,
    pending,
  });
  return {
    link,
    pending,
    lastApplied: lastApplied?.action ?? null,
    decision,
    foreign,
  };
}

/**
 * O que a sync faria por este cliente, dado o estado do ciclo — SOMENTE
 * LEITURA, sem lock. É o que a prévia de implantação mostra.
 */
export async function planBoltenAction(
  db: Db,
  scope: BoltenActionScope,
  lifecycleState: CustomerLifecycleState | null,
): Promise<BoltenActionPlan> {
  return planForLink(db, scope, await readLiveLink(db, scope), lifecycleState);
}

/**
 * Cancela UMA ação pendente, pelo sistema, e conta isso na trilha do negócio
 * dela. Condicional no status: se outra transação já a resolveu, nada é
 * sobrescrito e nenhum evento é gravado.
 */
async function cancelPendingAction(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    space: string;
    action: Pick<BoltenPendingRow, "id" | "dealId" | "action">;
    reason: BoltenActionCancelReason;
    note?: string;
    now: Date;
  },
): Promise<boolean> {
  const result = await tx.boltenProjectAction.updateMany({
    where: { id: input.action.id, status: "PENDING" },
    data: {
      status: "CANCELLED",
      cancelledAt: input.now,
      cancelReason: input.reason,
      ...(input.note ? { note: input.note } : {}),
    },
  });
  if (result.count !== 1) return false;
  await recordCommercialEventTx(tx, {
    tenantId: input.tenantId,
    space: input.space,
    type: "lifecycle.bolten_action_cancelled",
    message: CANCEL_MESSAGE[input.reason],
    dealId: input.action.dealId,
    metadata: {
      action: input.action.action,
      actionId: input.action.id,
      reason: input.reason,
    },
  });
  return true;
}

export interface BoltenSyncOutcome {
  /** Motivo do cancelamento da pendência deste cliente, se houve. */
  cancelled: BoltenActionCancelReason | null;
  created: BoltenProjectActionKind | null;
  /** Pendências de outros clientes canceladas por serem do projeto deste. */
  foreignCancelled: number;
}

/**
 * Leva a fila do cliente ao que o ciclo de vida exige AGORA. Idempotente:
 * rodar de novo sem fato novo não grava nada.
 *
 * Tem de ser chamada com o `tx` do reconcile (lock do Deal já tomado). Cancela
 * o que ficou velho e abre o que falta na MESMA transação.
 *
 * Erro aqui (inclusive violação de unicidade) NÃO é tratado nem engolido: sobe
 * para o savepoint do reconcile, que desfaz só o que a sync escreveu, registra
 * a falha e deixa o ciclo de vida seguir. A próxima reconciliação refaz.
 */
export async function syncBoltenAction(
  tx: Prisma.TransactionClient,
  input: BoltenActionScope & {
    dealId: string;
    /** Estado DERIVADO do ciclo; `null` = cliente fora do ciclo. */
    lifecycleState: CustomerLifecycleState | null;
    now: Date;
  },
): Promise<BoltenSyncOutcome> {
  const scope: BoltenActionScope = {
    tenantId: input.tenantId,
    space: input.space,
    clientId: input.clientId,
  };
  await acquireBoltenClientLock(tx, scope);
  const link = await lockLinkedProject(tx, scope);
  await cancelFrameworkPendingAfterRollback(tx, scope, input.now);
  const plan = await planForLink(tx, scope, link, input.lifecycleState);

  const outcome: BoltenSyncOutcome = {
    cancelled: null,
    created: null,
    foreignCancelled: 0,
  };
  const { decision } = plan;

  if (decision.cancel && plan.pending) {
    const done = await cancelPendingAction(tx, {
      tenantId: input.tenantId,
      space: input.space,
      action: plan.pending,
      reason: decision.cancel,
      now: input.now,
    });
    if (done) outcome.cancelled = decision.cancel;
  }

  // O projeto é deste cliente agora: a pendência que outro cliente deixou
  // para ele não pode ser aplicada — e tem de sair ANTES de abrir a nova, ou
  // haveria duas ações pendentes para o mesmo projeto.
  for (const stale of plan.foreign) {
    const done = await cancelPendingAction(tx, {
      tenantId: input.tenantId,
      space: input.space,
      action: stale,
      reason: stale.reason,
      note: PROJECT_MOVED_NOTE,
      now: input.now,
    });
    if (done) outcome.foreignCancelled += 1;
  }

  if (decision.create && plan.link && input.lifecycleState) {
    const sequence = await nextBoltenSequence(tx, scope);
    // `create` puro, sem ON CONFLICT: sob os três locks e com o que estava
    // velho já cancelado, o banco não tem por que recusar. Se recusar (dedupKey
    // ou um dos índices de PENDING única), há um escritor fora deste fluxo — e
    // isso tem de aparecer, não sumir.
    const created = await tx.boltenProjectAction.create({
      data: {
        tenantId: input.tenantId,
        space: input.space,
        clientId: input.clientId,
        dealId: input.dealId,
        integrationId: plan.link.integrationId,
        externalProjectId: plan.link.externalProjectId,
        action: decision.create,
        status: "PENDING",
        sequence,
        requestedAt: input.now,
        reason: input.lifecycleState,
        dedupKey: `${input.clientId}:${sequence}`,
      },
      select: { id: true },
    });
    outcome.created = decision.create;
    await recordCommercialEventTx(tx, {
      tenantId: input.tenantId,
      space: input.space,
      type: "lifecycle.bolten_action_required",
      message: BOLTEN_ACTION_MESSAGE[decision.create],
      dealId: input.dealId,
      metadata: { action: decision.create, actionId: created.id, sequence },
    });
  }

  return outcome;
}

/**
 * Cancela as pendências de clientes que SAÍRAM do ciclo de vida (negócio
 * excluído, por exemplo): ninguém mais reconcilia esses clientes, então a
 * sync nunca chegaria neles e a ação ficaria presa — não há cancelamento
 * manual. Chamada ao fim de cada rodada do ciclo, com os clientes avaliados.
 *
 * Só toca o que foi pedido ANTES desta rodada começar: uma ação aberta agora
 * por um reconcile concorrente (pagamento chegando) não é derrubada.
 */
export async function cancelBoltenActionsOutsideLifecycle(input: {
  tenantId: string;
  space: string;
  evaluatedClientIds: readonly string[];
  cycleStartedAt: Date;
  now: Date;
}): Promise<number> {
  const orphans = await prisma.boltenProjectAction.findMany({
    where: {
      tenantId: input.tenantId,
      space: input.space,
      status: "PENDING",
      requestedAt: { lt: input.cycleStartedAt },
      clientId: { notIn: [...input.evaluatedClientIds] },
    },
    select: { id: true, clientId: true, dealId: true, action: true },
  });

  let cancelled = 0;
  for (const orphan of orphans) {
    await prisma.$transaction(async (tx) => {
      await acquireBoltenClientLock(tx, {
        tenantId: input.tenantId,
        space: input.space,
        clientId: orphan.clientId,
      });
      const done = await cancelPendingAction(tx, {
        tenantId: input.tenantId,
        space: input.space,
        action: orphan,
        reason: "SYSTEM_STALE",
        note: "Cliente fora do ciclo de vida.",
        now: input.now,
      });
      if (done) cancelled += 1;
    });
  }
  return cancelled;
}

/**
 * Quando o projeto do cliente esteve DESLIGADO na Bolten, pelas ações
 * confirmadas: `DEACTIVATE.appliedAt` abre o período, o `REACTIVATE.appliedAt`
 * seguinte fecha. É a leitura histórica que o custo real (4D.2) vai consumir
 * para parar de contar custo nesses dias. Ainda não é usada pelo 4D.1.
 */
export async function listBoltenOffPeriods(
  scope: BoltenActionScope,
): Promise<BoltenOffPeriod[]> {
  const applied = await prisma.boltenProjectAction.findMany({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      clientId: scope.clientId,
      status: "APPLIED",
      appliedAt: { not: null },
    },
    orderBy: [{ appliedAt: "asc" }, { sequence: "asc" }],
    select: { externalProjectId: true, action: true, appliedAt: true },
  });
  return buildBoltenOffPeriods(
    applied.map((row) => ({
      externalProjectId: row.externalProjectId,
      action: row.action,
      appliedAt: row.appliedAt as Date,
    })),
  );
}
