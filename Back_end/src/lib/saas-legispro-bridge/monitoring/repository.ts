/**
 * Feature-063 — monitoramento SIJ do LegisPro, lado da LeadForge.
 *
 * - `receiveMonitoringRequest`: pedido estruturado do LegisPro (rota de máquina).
 *   Idempotente pela chave do LegisPro, que é a MESMA do chamado de reserva
 *   (`/suporte`): se a reserva chegou antes, o pedido de suporte existente é
 *   reaproveitado e não nasce outro chamado.
 * - `applyMonitoringAction`: ação da equipe (Gestão SaaS). Trava otimista por
 *   `actionSeq`; uma ação por vez aguardando o LegisPro.
 * - `processMonitoringOutbox`: envia as ações ao LegisPro (ponte v1, mesma
 *   `Idempotency-Key` em toda tentativa) e repete com backoff.
 * - `sweepMonitoringSla`: prazo de 24 h (aviso a 4 h e no atraso), uma vez por
 *   estágio.
 * - `loadMonitoringAdmin`: fila e números da Gestão SaaS, sem dado jurídico.
 *
 * Nada aqui cobra, muda preço ou ativa OAB sozinho.
 */
import { Prisma, type PrismaClient } from "@prisma/client";
import { ConflictError, NotFoundError } from "@backend/lib/api-errors";
import { createSupportRequest } from "@backend/lib/saas-support/repository";
import { createNotificationsIdempotent } from "@backend/lib/notificacoes/repository";
import { ANNOUNCEMENT_OWNER } from "@backend/lib/saas-announcements/owner";
import { notifyOrganization } from "@backend/lib/saas-client-notifications/notify";
import { loadProductAccess } from "@backend/lib/saas-billing/access";
import { parseOfferSnapshot } from "@backend/lib/saas-catalog/publication";
import { logTicketEvent } from "@backend/lib/tickets/repository";
import { SUPPORT_TICKET_SPACE } from "@backend/lib/saas-support/materialize";
import {
  postLegisproActivationAction,
  readBridgeConfig,
  type BridgeConfig,
} from "../client";
import { parseLegisproFacts } from "../facts";
import { organizationOwnerUserId } from "../support-bridge";
import {
  MONITORING_STATUS_LABEL,
  OPEN_STATUSES,
  OUTBOX_ALERT_AFTER,
  OUTBOX_BACKOFF_MIN,
  planAction,
  slaStageOf,
  type MonitoringAction,
  type MonitoringOperation,
  type MonitoringStatus,
} from "./types";
import type {
  MonitoringActionInput,
  MonitoringRequestInput,
} from "./validation";

type Db = PrismaClient;

/** Serviço de cobrança única do retroativo adicional no catálogo (Feature-029.4). */
export const SIJ_RETRO_SERVICE_KEY = "sij_retroativo";
/** Recurso externo com o custo do fornecedor por OAB (`ExternalAddon.featureKey`). */
export const SIJ_COST_FEATURE_KEY = "legispro.sij_oab";
const PRODUCT = "erp_juridico";
const LEASE_MS = 2 * 60_000;
const HISTORY_MAX = 50;

interface HistoryEntry {
  at: string;
  event: string;
  by: string;
  detail?: string;
}

function appendHistory(current: unknown, entry: HistoryEntry): HistoryEntry[] {
  const list = Array.isArray(current) ? (current as HistoryEntry[]) : [];
  return [...list, entry].slice(-HISTORY_MAX);
}

/* -------------------------------- alertas -------------------------------- */

/** Sino da equipe (Masters humanos ativos), uma vez por evento (`dedupKey`). */
async function notifyMasters(
  db: Db,
  input: {
    type: string;
    title: string;
    message: string;
    requestId: string;
    dedup: string;
  },
): Promise<void> {
  try {
    const masters = await db.user.findMany({
      where: { isMasterAdmin: true, active: true, kind: "HUMAN" },
      select: { id: true },
    });
    if (!masters.length) return;
    await createNotificationsIdempotent(
      db,
      masters.map((m) => ({
        tenantId: ANNOUNCEMENT_OWNER.tenantId,
        space: ANNOUNCEMENT_OWNER.space,
        userId: m.id,
        type: input.type,
        title: input.title,
        message: input.message,
        entityType: "legispro_monitoring",
        entityId: input.requestId,
        dedupKey: `lf063:${input.dedup}:${m.id}`,
      })),
    );
  } catch {
    // Aviso nunca derruba o fluxo.
  }
}

/* ------------------------------- recebimento ------------------------------ */

function ticketText(
  orgName: string,
  data: MonitoringRequestInput,
  packageCode: string | null,
  payment: string,
): { subject: string; description: string } {
  const oab = `OAB ${data.oab.uf} ${data.oab.number}`;
  const deactivate = data.operation === "DEACTIVATE";
  const retro = data.retro
    ? `sim, ${data.retro.months} meses (${data.retro.kind === "FREE" ? "gratuito" : "adicional"}; ${data.retro.status})`
    : "não";
  const description = [
    deactivate
      ? "Pedido de DESATIVAÇÃO no fornecedor SIJ (evitar custo recorrente)."
      : "Pedido de ativação do monitoramento SIJ.",
    `Escritório: ${orgName}`,
    `Solicitante: ${data.requester ? `${data.requester.name} <${data.requester.email}>` : "sistema LegisPro"}`,
    `Nome profissional: ${data.professionalName ?? "não informado"}`,
    oab,
    `Plano: ${packageCode ?? "não identificado"} · Pagamento: ${payment}`,
    deactivate
      ? `Motivo: ${data.reason ?? "não informado"}`
      : `Busca retroativa: ${retro}`,
    `Prazo: ${new Date(data.slaDueAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })} (24 horas)`,
    `Pedido LegisPro: #${data.requestId}`,
    "Atender em Gestão SaaS → Monitoramento LegisPro.",
  ].join("\n");
  return {
    subject: `${deactivate ? "Desativação" : "Ativação"} SIJ — ${oab}`,
    description,
  };
}

export async function receiveMonitoringRequest(
  db: Db,
  organizationId: string,
  data: MonitoringRequestInput,
  now: Date = new Date(),
): Promise<{ created: boolean; requestId: string; ticketId: string | null }> {
  const select = {
    id: true,
    organizationId: true,
    supportRequest: { select: { ticket: { select: { protocol: true } } } },
  } as const;
  const reply = (row: {
    id: string;
    organizationId: string;
    supportRequest: { ticket: { protocol: string | null } | null } | null;
  }) => {
    if (row.organizationId !== organizationId) {
      throw new ConflictError("Não foi possível registrar o pedido.");
    }
    return {
      created: false,
      requestId: row.id,
      ticketId: row.supportRequest?.ticket?.protocol ?? null,
    };
  };

  const byKey = await db.legisproMonitoringRequest.findUnique({
    where: { idempotencyKey: data.idempotencyKey },
    select,
  });
  if (byKey) return reply(byKey);
  const byLegispro = await db.legisproMonitoringRequest.findUnique({
    where: {
      organizationId_legisproRequestId: {
        organizationId,
        legisproRequestId: data.requestId,
      },
    },
    select,
  });
  if (byLegispro) return reply(byLegispro);
  // Ativação já aberta para esta OAB: devolve a existente ANTES de abrir
  // chamado (o índice parcial ainda protege a corrida).
  if (data.operation === "ACTIVATE") {
    const openSameOab = await db.legisproMonitoringRequest.findFirst({
      where: {
        organizationId,
        oabUf: data.oab.uf,
        oabNumber: data.oab.number,
        operation: "ACTIVATE",
        status: { in: [...OPEN_STATUSES] },
      },
      select,
    });
    if (openSameOab) return reply(openSameOab);
  }

  const ownerId = await organizationOwnerUserId(db, organizationId);
  if (!ownerId) {
    throw new ConflictError(
      "O escritório ainda não tem titular ativo na LeadForge para receber o chamado.",
    );
  }
  const [org, access, subscription] = await Promise.all([
    db.saasOrganization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { name: true },
    }),
    loadProductAccess(db, organizationId, PRODUCT, now).catch(() => null),
    db.saasSubscription.findFirst({
      where: { organizationId, product: { key: PRODUCT } },
      orderBy: { createdAt: "desc" },
      select: { packageCode: true },
    }),
  ]);
  const payment = access ?? "unknown";
  const packageCode = subscription?.packageCode ?? null;
  const text = ticketText(org.name, data, packageCode, payment);

  // Mesma chave da reserva pelo suporte: se ela chegou antes, é reaproveitada.
  const support = await createSupportRequest(db, {
    organizationId,
    userId: ownerId,
    // Pedido de sistema: o teto de chamados do cliente não se aplica (a rota
    // de máquina já limita por escritório).
    rateKey: `legispro-sij:${data.idempotencyKey}`,
    data: {
      category: "LEGAL_MONITORING",
      subject: text.subject,
      description: text.description,
      idempotencyKey: data.idempotencyKey,
    },
  });

  let row;
  try {
    row = await db.legisproMonitoringRequest.create({
      data: {
        organizationId,
        legisproRequestId: data.requestId,
        idempotencyKey: data.idempotencyKey,
        operation: data.operation,
        reason: data.reason,
        professionalName: data.professionalName,
        oabUf: data.oab.uf,
        oabNumber: data.oab.number,
        legisproOabStatus: data.oab.sijStatus,
        packageCode,
        paymentStatus: payment,
        requesterName: data.requester?.name ?? null,
        requesterEmail: data.requester?.email ?? null,
        retroKind: data.retro?.kind ?? null,
        retroMonths: data.retro?.months ?? null,
        retroStatus: data.retro?.status ?? null,
        slaDueAt: new Date(data.slaDueAt),
        supportRequestId: support.request.id,
        history: [
          { at: now.toISOString(), event: "RECEIVED", by: "legispro" },
        ] as unknown as Prisma.InputJsonValue,
      },
      select: { id: true },
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      // Corrida com o mesmo envio, ou ativação já aberta para esta OAB.
      const again =
        (await db.legisproMonitoringRequest.findUnique({
          where: { idempotencyKey: data.idempotencyKey },
          select,
        })) ??
        (await db.legisproMonitoringRequest.findFirst({
          where: {
            organizationId,
            oabUf: data.oab.uf,
            oabNumber: data.oab.number,
            operation: "ACTIVATE",
            status: { in: [...OPEN_STATUSES] },
          },
          select,
        }));
      if (again) return reply(again);
    }
    throw error;
  }

  const oab = `OAB ${data.oab.uf} ${data.oab.number}`;
  if (data.operation === "DEACTIVATE") {
    await notifyMasters(db, {
      type: "saas.legispro_monitoring.deactivation",
      title: "Cancelamento pendente no SIJ",
      message: `${org.name}: remover a ${oab} do fornecedor (${data.reason ?? "sem motivo"}).`,
      requestId: row.id,
      dedup: `${row.id}:new`,
    });
  } else {
    await notifyMasters(db, {
      type: "saas.legispro_monitoring.new",
      title: "Nova solicitação de monitoramento SIJ",
      message: `${org.name}: ativar a ${oab} em até 24 horas.`,
      requestId: row.id,
      dedup: `${row.id}:new`,
    });
  }
  if (data.retro?.kind === "PAID" && data.retro.status === "AWAITING_PAYMENT") {
    await notifyMasters(db, {
      type: "saas.legispro_monitoring.retro_payment",
      title: "Retroativo aguardando pagamento",
      message: `${org.name}: retroativo adicional da ${oab} aguarda pagamento confirmado.`,
      requestId: row.id,
      dedup: `${row.id}:retro-payment`,
    });
  }
  // `ticketId` do contrato = protocolo do chamado (nulo até o agendador criar).
  return {
    created: true,
    requestId: row.id,
    ticketId: support.request.protocol,
  };
}

/* ------------------------------ ação da equipe ---------------------------- */

const CLIENT_TEXT = {
  ACTIVATED: {
    title: "Monitoramento SIJ ativo",
    body: "A OAB foi ativada no fornecedor. As publicações passam a chegar no LegisPro.",
  },
  WAITING_INFO: {
    title: "Precisamos de informações para ativar o SIJ",
    body: "Nossa equipe precisa de um dado para concluir a ativação. Veja o chamado de suporte.",
  },
} as const;

export async function applyMonitoringAction(
  db: Db,
  id: string,
  input: MonitoringActionInput,
  actor: { userId: string; name: string },
  deps: {
    now?: Date;
    config?: BridgeConfig | null;
    fetchImpl?: typeof fetch;
  } = {},
): Promise<{ status: MonitoringStatus; pendingSync: boolean }> {
  const now = deps.now ?? new Date();
  const row = await db.legisproMonitoringRequest.findUnique({
    where: { id },
    select: {
      id: true,
      organizationId: true,
      operation: true,
      status: true,
      retroKind: true,
      retroStatus: true,
      pendingAction: true,
      actionSeq: true,
      history: true,
      oabUf: true,
      oabNumber: true,
      supportRequest: { select: { ticketId: true } },
    },
  });
  if (!row) throw new NotFoundError("Pedido não encontrado.");
  if (row.pendingAction !== null) {
    throw new ConflictError(
      "A ação anterior ainda está sendo enviada ao LegisPro. Aguarde e tente de novo.",
    );
  }
  const action = input.acao as MonitoringAction;
  const actorLabel = actor.name.slice(0, 120);
  const plan = planAction(
    {
      operation: row.operation as MonitoringOperation,
      status: row.status as MonitoringStatus,
      retroKind: row.retroKind,
      retroStatus: row.retroStatus,
    },
    action,
    input,
    actorLabel,
  );

  if (action === "liberar-retro") {
    const order = await db.saasServiceOrder.findUnique({
      where: { id: input.serviceOrderId! },
      select: {
        organizationId: true,
        serviceKey: true,
        status: true,
        retroForMonitoring: { select: { id: true } },
      },
    });
    if (
      !order ||
      order.organizationId !== row.organizationId ||
      order.serviceKey !== SIJ_RETRO_SERVICE_KEY ||
      order.status !== "paid"
    ) {
      throw new ConflictError(
        "Pagamento não encontrado, não pago ou de outro serviço.",
      );
    }
    if (order.retroForMonitoring) {
      throw new ConflictError("Este pagamento já liberou outro retroativo.");
    }
  }

  const seq = row.actionSeq + 1;
  const pending = plan.legispro
    ? {
        action: plan.legispro.action,
        body: plan.legispro.body,
        key: `lf063:${row.id}:${plan.legispro.action}:${seq}`,
      }
    : null;
  const terminal = ["ACTIVATED", "DEACTIVATED", "FAILED", "CANCELLED"].includes(
    plan.status,
  );
  try {
    const updated = await db.legisproMonitoringRequest.updateMany({
      where: { id: row.id, actionSeq: row.actionSeq },
      data: {
        status: plan.status,
        ...(plan.retroStatus !== undefined
          ? { retroStatus: plan.retroStatus }
          : {}),
        ...(action === "liberar-retro"
          ? { retroServiceOrderId: input.serviceOrderId }
          : {}),
        pendingAction: pending
          ? (pending as unknown as Prisma.InputJsonValue)
          : Prisma.DbNull,
        actionSeq: seq,
        actionAttempts: 0,
        actionNextAt: pending ? now : null,
        lastError: null,
        ...(terminal ? { closedAt: now } : {}),
        history: appendHistory(row.history, {
          at: now.toISOString(),
          event: action,
          by: actorLabel,
          ...(input.codigo ? { detail: input.codigo.slice(0, 60) } : {}),
        }) as unknown as Prisma.InputJsonValue,
      },
    });
    if (updated.count === 0) {
      throw new ConflictError("O pedido mudou enquanto você agia. Recarregue.");
    }
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      throw new ConflictError("Este pagamento já liberou outro retroativo.");
    }
    throw error;
  }

  const ticketId = row.supportRequest?.ticketId;
  if (ticketId) {
    await logTicketEvent({
      space: SUPPORT_TICKET_SPACE,
      ticketId,
      type: "ticket.legispro_monitoring",
      message: `Monitoramento SIJ: ${MONITORING_STATUS_LABEL[plan.status]} (${action}).`,
      userId: actor.userId,
    }).catch(() => undefined);
  }
  if (plan.notifyClient) {
    const text = CLIENT_TEXT[plan.notifyClient];
    await notifyOrganization(db, {
      organizationId: row.organizationId,
      productKey: PRODUCT,
      category: "SYSTEM",
      title: text.title,
      body: `${text.body} (OAB ${row.oabUf} ${row.oabNumber})`,
      href: "/painel/configuracoes",
      dedupKey: `lf063:${row.id}:client:${plan.notifyClient}`,
    }).catch(() => undefined);
  }
  if (pending) {
    await processMonitoringOutbox(db, {
      now,
      onlyId: row.id,
      config: deps.config,
      fetchImpl: deps.fetchImpl,
    });
  }
  const after = await db.legisproMonitoringRequest.findUniqueOrThrow({
    where: { id: row.id },
    select: { status: true, pendingAction: true },
  });
  return {
    status: after.status as MonitoringStatus,
    pendingSync: after.pendingAction !== null,
  };
}

/* --------------------------------- fila ---------------------------------- */

interface PendingAction {
  action: string;
  body: Record<string, unknown>;
  key: string;
}

/**
 * Envia ao LegisPro as ações pendentes cujo prazo chegou. Lease curto contra
 * envio duplo; a chave é a mesma em toda tentativa.
 */
export async function processMonitoringOutbox(
  db: Db,
  deps: {
    now?: Date;
    onlyId?: string;
    limit?: number;
    config?: BridgeConfig | null;
    fetchImpl?: typeof fetch;
  } = {},
): Promise<{ sent: number; retrying: number; rejected: number }> {
  const now = deps.now ?? new Date();
  const config = deps.config === undefined ? readBridgeConfig() : deps.config;
  const rows = await db.legisproMonitoringRequest.findMany({
    where: {
      ...(deps.onlyId ? { id: deps.onlyId } : {}),
      pendingAction: { not: Prisma.DbNull },
      actionNextAt: { lte: now },
    },
    orderBy: { actionNextAt: "asc" },
    take: deps.limit ?? 20,
    select: {
      id: true,
      organizationId: true,
      legisproRequestId: true,
      pendingAction: true,
      actionSeq: true,
      actionAttempts: true,
      actionNextAt: true,
      history: true,
      organization: { select: { name: true } },
    },
  });
  const out = { sent: 0, retrying: 0, rejected: 0 };
  for (const row of rows) {
    const claimed = await db.legisproMonitoringRequest.updateMany({
      where: {
        id: row.id,
        actionSeq: row.actionSeq,
        actionNextAt: row.actionNextAt,
      },
      data: { actionNextAt: new Date(now.getTime() + LEASE_MS) },
    });
    if (claimed.count === 0) continue;
    const pending = row.pendingAction as unknown as PendingAction;
    const result = await postLegisproActivationAction(
      config,
      row.legisproRequestId,
      pending.action,
      pending.body,
      pending.key,
      deps.fetchImpl,
    );
    if (result.kind === "ok") {
      out.sent++;
      await db.legisproMonitoringRequest.updateMany({
        where: { id: row.id, actionSeq: row.actionSeq },
        data: {
          pendingAction: Prisma.DbNull,
          actionAttempts: 0,
          actionNextAt: null,
          lastError: null,
          history: appendHistory(row.history, {
            at: now.toISOString(),
            event: "SYNCED",
            by: "legispro",
            detail: pending.action,
          }) as unknown as Prisma.InputJsonValue,
        },
      });
      continue;
    }
    if (result.kind === "rejected") {
      out.rejected++;
      await db.legisproMonitoringRequest.updateMany({
        where: { id: row.id, actionSeq: row.actionSeq },
        data: {
          pendingAction: Prisma.DbNull,
          actionNextAt: null,
          lastError: `REJECTED:${result.error}`.slice(0, 80),
          history: appendHistory(row.history, {
            at: now.toISOString(),
            event: "REJECTED",
            by: "legispro",
            detail: `${pending.action}:${result.error}`.slice(0, 60),
          }) as unknown as Prisma.InputJsonValue,
        },
      });
      await notifyMasters(db, {
        type: "saas.legispro_monitoring.sync_failed",
        title: "LegisPro recusou uma ação do monitoramento",
        message: `${row.organization.name}: a ação "${pending.action}" foi recusada (${result.error}). Confira o pedido.`,
        requestId: row.id,
        dedup: `${row.id}:rejected:${pending.key}`,
      });
      continue;
    }
    out.retrying++;
    const attempts = row.actionAttempts + 1;
    const minutes =
      OUTBOX_BACKOFF_MIN[
        Math.min(attempts - 1, OUTBOX_BACKOFF_MIN.length - 1)
      ]!;
    const code =
      result.kind === "bridge_off"
        ? "BRIDGE_OFF"
        : `RETRY${result.status ? `_${result.status}` : ""}`;
    await db.legisproMonitoringRequest.updateMany({
      where: { id: row.id, actionSeq: row.actionSeq },
      data: {
        actionAttempts: attempts,
        actionNextAt: new Date(now.getTime() + minutes * 60_000),
        lastError: code,
      },
    });
    if (attempts >= OUTBOX_ALERT_AFTER) {
      await notifyMasters(db, {
        type: "saas.legispro_monitoring.sync_failed",
        title: "Falha de comunicação com o LegisPro",
        message: `${row.organization.name}: a ação "${pending.action}" ainda não chegou ao LegisPro (${code}). Nova tentativa automática.`,
        requestId: row.id,
        dedup: `${row.id}:retry:${pending.key}`,
      });
    }
  }
  return out;
}

/* --------------------------------- prazo --------------------------------- */

/**
 * Prazo de 24 h: aviso a 4 h do vencimento e no atraso, uma vez por estágio.
 * Pedido com pagamento pendente não conta prazo (a situação é atualizada aqui).
 */
export async function sweepMonitoringSla(
  db: Db,
  now: Date = new Date(),
): Promise<{ near: number; late: number }> {
  const rows = await db.legisproMonitoringRequest.findMany({
    where: { status: { in: [...OPEN_STATUSES] } },
    select: {
      id: true,
      organizationId: true,
      operation: true,
      slaDueAt: true,
      slaStage: true,
      paymentStatus: true,
      oabUf: true,
      oabNumber: true,
      organization: { select: { name: true } },
    },
    take: 500,
  });
  const out = { near: 0, late: 0 };
  for (const row of rows) {
    let payment = row.paymentStatus;
    if (payment !== "active") {
      const fresh = await loadProductAccess(
        db,
        row.organizationId,
        PRODUCT,
        now,
      ).catch(() => null);
      if (fresh && fresh !== payment) {
        payment = fresh;
        await db.legisproMonitoringRequest.update({
          where: { id: row.id },
          data: { paymentStatus: fresh },
        });
      }
    }
    // Desativação não depende de pagamento: o custo corre do mesmo jeito.
    if (payment === "awaiting_payment" && row.operation === "ACTIVATE")
      continue;
    const stage = slaStageOf(row.slaDueAt, now);
    if (stage === "OK" || stage === row.slaStage) continue;
    await db.legisproMonitoringRequest.update({
      where: { id: row.id },
      data: { slaStage: stage },
    });
    const oab = `OAB ${row.oabUf} ${row.oabNumber}`;
    if (stage === "NEAR") out.near++;
    else out.late++;
    await notifyMasters(db, {
      type: `saas.legispro_monitoring.sla_${stage.toLowerCase()}`,
      title:
        stage === "NEAR"
          ? "Monitoramento SIJ vence em até 4 horas"
          : "Prazo de 24 horas do monitoramento SIJ ultrapassado",
      message: `${row.organization.name}: ${row.operation === "DEACTIVATE" ? "desativação" : "ativação"} da ${oab}.`,
      requestId: row.id,
      dedup: `${row.id}:sla:${stage}`,
    });
  }
  return out;
}

/* --------------------------------- painel -------------------------------- */

export interface MonitoringAdminItem {
  id: string;
  organizationName: string;
  operation: string;
  reason: string | null;
  status: string;
  statusLabel: string;
  professionalName: string | null;
  oab: string;
  packageCode: string | null;
  paymentStatus: string;
  requester: string | null;
  retro: { kind: string; months: number | null; status: string | null } | null;
  slaDueAt: string;
  slaStage: string;
  overdue: boolean;
  pendingSync: boolean;
  lastError: string | null;
  ticketId: string | null;
  history: HistoryEntry[];
  createdAt: string;
}

export interface MonitoringAdminSummary {
  awaiting: number;
  registeredAtVendor: number;
  activeLocal: number;
  /** OABs ATIVAS segundo o LegisPro (fatos); `null` = LegisPro sem o campo. */
  activeReported: number | null;
  late: number;
  retro: { awaitingPayment: number; queuedOrRunning: number; total: number };
  pendingDeactivation: number;
  pendingSync: number;
  cost: {
    configured: boolean;
    unitCents: number | null;
    mode: string | null;
    /** Base do cálculo: OABs ativas (mensal) ou cadastros do mês (por cadastro). */
    basisUnits: number;
    estimateCents: number | null;
  };
  revenue: {
    /** Extras do módulo jur.sij ativos (preço mensal congelado na versão). */
    addonsMonthlyCents: number;
    /** Retroativos avulsos pagos no mês. */
    retroThisMonthCents: number;
    /** SIJ incluso em Plus/Premium não é separável do preço do pacote. */
    includedInPackages: "not_separable";
  };
  marginEstimateCents: number | null;
}

function monthStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export async function loadMonitoringAdmin(
  db: Db,
  filters: { status?: string; operacao?: string; atrasados?: "1" },
  now: Date = new Date(),
): Promise<{ items: MonitoringAdminItem[]; summary: MonitoringAdminSummary }> {
  const where: Prisma.LegisproMonitoringRequestWhereInput = {
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.operacao ? { operation: filters.operacao } : {}),
    ...(filters.atrasados
      ? { status: { in: [...OPEN_STATUSES] }, slaDueAt: { lt: now } }
      : {}),
  };
  const rows = await db.legisproMonitoringRequest.findMany({
    where,
    orderBy: [{ slaDueAt: "asc" }],
    take: 200,
    select: {
      id: true,
      operation: true,
      reason: true,
      status: true,
      professionalName: true,
      oabUf: true,
      oabNumber: true,
      packageCode: true,
      paymentStatus: true,
      requesterName: true,
      retroKind: true,
      retroMonths: true,
      retroStatus: true,
      slaDueAt: true,
      slaStage: true,
      pendingAction: true,
      lastError: true,
      history: true,
      createdAt: true,
      organization: { select: { name: true } },
      supportRequest: { select: { ticketId: true } },
    },
  });
  const items: MonitoringAdminItem[] = rows.map((r) => ({
    id: r.id,
    organizationName: r.organization.name,
    operation: r.operation,
    reason: r.reason,
    status: r.status,
    statusLabel:
      MONITORING_STATUS_LABEL[r.status as MonitoringStatus] ?? r.status,
    professionalName: r.professionalName,
    oab: `${r.oabUf} ${r.oabNumber}`,
    packageCode: r.packageCode,
    paymentStatus: r.paymentStatus,
    requester: r.requesterName,
    retro: r.retroKind
      ? { kind: r.retroKind, months: r.retroMonths, status: r.retroStatus }
      : null,
    slaDueAt: r.slaDueAt.toISOString(),
    slaStage: r.slaStage,
    overdue:
      (OPEN_STATUSES as readonly string[]).includes(r.status) &&
      r.slaDueAt < now,
    pendingSync: r.pendingAction !== null,
    lastError: r.lastError,
    ticketId: r.supportRequest?.ticketId ?? null,
    history: (Array.isArray(r.history)
      ? r.history
      : []) as unknown as HistoryEntry[],
    createdAt: r.createdAt.toISOString(),
  }));

  const open = [...OPEN_STATUSES];
  const start = monthStart(now);
  const [
    awaiting,
    registeredAtVendor,
    activeLocal,
    late,
    retroAwaiting,
    retroQueued,
    retroTotal,
    pendingDeactivation,
    pendingSync,
    registrationsThisMonth,
    snapshots,
    cost,
    addons,
    retroOrders,
  ] = await Promise.all([
    db.legisproMonitoringRequest.count({
      where: {
        operation: "ACTIVATE",
        status: { in: ["NEW", "IN_PROGRESS", "WAITING_INFO"] },
      },
    }),
    db.legisproMonitoringRequest.count({
      where: { operation: "ACTIVATE", status: "REGISTERED_AT_VENDOR" },
    }),
    db.legisproMonitoringRequest.count({
      where: { operation: "ACTIVATE", status: "ACTIVATED" },
    }),
    db.legisproMonitoringRequest.count({
      where: { status: { in: open }, slaDueAt: { lt: now } },
    }),
    db.legisproMonitoringRequest.count({
      where: { retroKind: "PAID", retroStatus: "AWAITING_PAYMENT" },
    }),
    db.legisproMonitoringRequest.count({
      where: { retroStatus: { in: ["QUEUED", "RUNNING", "RELEASED"] } },
    }),
    db.legisproMonitoringRequest.count({ where: { retroKind: { not: null } } }),
    db.legisproMonitoringRequest.count({
      where: { operation: "DEACTIVATE", status: { in: open } },
    }),
    db.legisproMonitoringRequest.count({
      where: { pendingAction: { not: Prisma.DbNull } },
    }),
    db.legisproMonitoringRequest.count({
      where: {
        operation: "ACTIVATE",
        status: { in: ["REGISTERED_AT_VENDOR", "ACTIVATED", "SUSPENDED"] },
        updatedAt: { gte: start },
      },
    }),
    db.saasProductUsageSnapshot.findMany({
      where: { productKey: PRODUCT },
      select: { facts: true },
    }),
    db.externalAddon.findFirst({
      where: {
        tenantId: ANNOUNCEMENT_OWNER.tenantId,
        space: ANNOUNCEMENT_OWNER.space,
        featureKey: SIJ_COST_FEATURE_KEY,
        active: true,
      },
      select: {
        costAmount: true,
        costBillingMode: true,
        exchangeRateToBRL: true,
      },
    }),
    db.saasSubscriptionAddon.findMany({
      where: { status: "active", subscription: { product: { key: PRODUCT } } },
      select: { addonKey: true, offerVersionId: true },
    }),
    db.saasServiceOrder.findMany({
      where: {
        serviceKey: SIJ_RETRO_SERVICE_KEY,
        status: "paid",
        paidAt: { gte: start },
      },
      select: { amountCents: true },
    }),
  ]);

  let reported: number | null = null;
  for (const snap of snapshots) {
    const facts = parseLegisproFacts(snap.facts);
    if (facts?.sijOabsActive !== undefined) {
      reported = (reported ?? 0) + facts.sijOabsActive;
    }
  }

  // Receita dos extras do SIJ: preço mensal congelado na versão de cada extra.
  let addonsMonthlyCents = 0;
  const versionIds = [...new Set(addons.map((a) => a.offerVersionId))];
  if (versionIds.length) {
    const versions = await db.saasOfferVersion.findMany({
      where: { id: { in: versionIds } },
      select: { id: true, snapshot: true },
    });
    const pricing = new Map(
      versions.map((v) => {
        try {
          return [v.id, parseOfferSnapshot(v.snapshot).pricing?.addons ?? {}];
        } catch {
          return [v.id, {}];
        }
      }),
    );
    for (const addon of addons) {
      const offer = pricing.get(addon.offerVersionId)?.[addon.addonKey];
      if (offer && offer.moduleKey === "jur.sij") {
        addonsMonthlyCents += offer.monthlyCents;
      }
    }
  }
  const retroThisMonthCents = retroOrders.reduce(
    (s, o) => s + o.amountCents,
    0,
  );

  const activeBasis = reported ?? activeLocal;
  const unitCents = cost
    ? Math.round(Number(cost.costAmount) * Number(cost.exchangeRateToBRL) * 100)
    : null;
  const perRegistration = cost?.costBillingMode === "ONE_TIME";
  const basisUnits = perRegistration ? registrationsThisMonth : activeBasis;
  const estimateCents = unitCents === null ? null : unitCents * basisUnits;

  return {
    items,
    summary: {
      awaiting,
      registeredAtVendor,
      activeLocal,
      activeReported: reported,
      late,
      retro: {
        awaitingPayment: retroAwaiting,
        queuedOrRunning: retroQueued,
        total: retroTotal,
      },
      pendingDeactivation,
      pendingSync,
      cost: {
        configured: cost !== null,
        unitCents,
        mode: cost?.costBillingMode ?? null,
        basisUnits,
        estimateCents,
      },
      revenue: {
        addonsMonthlyCents,
        retroThisMonthCents,
        includedInPackages: "not_separable",
      },
      marginEstimateCents:
        estimateCents === null
          ? null
          : addonsMonthlyCents + retroThisMonthCents - estimateCents,
    },
  };
}
