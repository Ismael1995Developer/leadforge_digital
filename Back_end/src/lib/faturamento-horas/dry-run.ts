/**
 * Dry-run financeiro do fechamento por horas — SOMENTE LEITURA.
 *
 * Compara, sessão a sessão, a regra ANTERIOR com a regra ATUAL do motor, sem
 * gravar nada e sem emitir cobrança:
 *
 * - anterior ("current"): só HUMAN; chamado cobra pela data da sessão, em
 *   qualquer status (`legacyTicketBasis`);
 * - atual ("proposed"): o próprio motor — HUMAN e AI (AI só com origem
 *   confiável), SYSTEM/MONITORING fora, chamado só `CLOSED` + faturável com
 *   competência no mês do `closedAt`, projeto pela data da sessão.
 *
 * Os dois lados usam `collectTimeItems` (mesma coleta e mesma precificação do
 * fechamento): não há segunda implementação da regra. Nenhuma taxa é fixa.
 *
 * O resultado traz identificadores internos (executor, usuário): é para uso
 * interno e NUNCA deve ser enviado a cliente.
 */

import {
  dayKeyInZone,
  isScheduleSnapshot,
} from "@backend/lib/usuarios/classify-hours";
import { collectTimeItems, type Db } from "./collect";
import type { CollectedTimeItem } from "./types";

export interface DryRunRow {
  entryId: string;
  taskId: string;
  sourceType: "PROJECT_TIME" | "TICKET_TIME";
  executor: string;
  entryOrigin: string | null;
  seconds: number;
  /** Dia local da sessão (AAAA-MM-DD, fuso da empresa). */
  sessionDay: string;
  projectPlanId: string | null;
  ticketId: string | null;
  ticketLabel: string | null;
  ticketStatus: string | null;
  clientId: string | null;
  rateCents: number | null;
  rateSource: string | null;
  /** Regra anterior (null = fora; 0 = sem cobrança). */
  currentAmountCents: number | null;
  currentCompetence: string | null;
  currentReason: string | null;
  /** Regra atual do motor. */
  proposedAmountCents: number | null;
  proposedCompetence: string | null;
  proposedReason: string | null;
  /** Fechamento ativo que já contém a sessão. */
  claimedRunId: string | null;
}

export interface DryRunTotals {
  currentCents: number;
  proposedCents: number;
  currentSeconds: number;
  proposedSeconds: number;
}

export interface DryRunReport {
  tenantId: string;
  space: string;
  from: string;
  to: string;
  timezone: string;
  rows: DryRunRow[];
  /** Por competência (AAAA-MM) e tipo. */
  byCompetence: Record<
    string,
    { PROJECT_TIME: DryRunTotals; TICKET_TIME: DryRunTotals }
  >;
  totals: DryRunTotals;
  exclusions: Array<{
    side: "current" | "proposed";
    reason: string;
    count: number;
    seconds: number;
  }>;
  anomalies: {
    /** Sessão HUMAN gravada por usuário `kind = AI` (chave de agente). */
    humanByAgent: string[];
    aiWithoutOrigin: string[];
    closedTicketWithoutDate: string[];
    /** HUMAN × AI sobrepostos na MESMA tarefa — revisão, nunca exclusão. */
    overlaps: Array<{
      taskId: string;
      humanEntryId: string;
      aiEntryId: string;
    }>;
    /** Sessão em mais de um fechamento ativo (não deveria existir). */
    multiClaimed: string[];
    /** Sessões de tarefa sem chamado nem projeto: fora da cobrança. */
    unlinked: { count: number; seconds: number };
    /**
     * Sessões de chamados encerrados no período que começaram ANTES dele: o
     * motor as inclui (competência = encerramento). Informativo — o dry-run
     * não tem mais janela de "lookback" que possa omiti-las, então
     * `omittedByLookback` é sempre 0.
     */
    olderSessionsIncluded: { count: number; seconds: number };
    omittedByLookback: 0;
    /** HUMAN classificada cuja soma normal+extra difere da duração. */
    durationClassMismatch: string[];
    /** HUMAN classificada, mas sem `scheduleSnapshot` (não reclassificável). */
    classifiedWithoutSnapshot: string[];
  };
}

export interface DryRunInput {
  tenantId: string;
  space: string;
  clientId?: string;
  /** Datas locais AAAA-MM-DD inclusivas, já convertidas em instantes. */
  from: string;
  to: string;
  periodStart: Date;
  periodEnd: Date;
  timezone: string;
}

const zero = (): DryRunTotals => ({
  currentCents: 0,
  proposedCents: 0,
  currentSeconds: 0,
  proposedSeconds: 0,
});

const monthOf = (d: Date, timezone: string) =>
  dayKeyInZone(d, timezone).slice(0, 7);

/** Competência de um item pelo motor: encerramento (chamado) ou sessão. */
function competenceOf(item: CollectedTimeItem): Date {
  return item.sourceType === "TICKET_TIME" && item.ticketClosedAt
    ? item.ticketClosedAt
    : item.startedAt;
}

interface Side {
  amount: number | null;
  reason: string | null;
  competence: string;
}

function sideOf(item: CollectedTimeItem, competence: Date, tz: string): Side {
  const p = item.priced;
  const base = { competence: monthOf(competence, tz) };
  if (item.claimedRunId) {
    return { ...base, amount: null, reason: "ALREADY_BILLED" };
  }
  if (p.status === "EXCLUDED") {
    return { ...base, amount: null, reason: p.exclusionReason };
  }
  return { ...base, amount: p.amountCents ?? 0, reason: null };
}

export async function buildDryRun(
  db: Db,
  input: DryRunInput,
): Promise<DryRunReport> {
  const { tenantId, space, timezone } = input;
  const filters = {
    tenantId,
    space,
    ...(input.clientId ? { clientId: input.clientId } : {}),
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
  };

  // Anterior: só HUMAN, chamado pela data da sessão. Atual: o motor.
  const [oldItems, newItems] = await Promise.all([
    collectTimeItems(db, {
      ...filters,
      executors: ["HUMAN"],
      legacyTicketBasis: true,
    }),
    collectTimeItems(db, filters),
  ]);
  const oldById = new Map(oldItems.map((i) => [i.entryId, i]));
  const newById = new Map(newItems.map((i) => [i.entryId, i]));
  const ids = [...new Set([...oldById.keys(), ...newById.keys()])];

  const rows: DryRunRow[] = [];
  const byCompetence: DryRunReport["byCompetence"] = {};
  const totals = zero();
  const excl = new Map<string, { count: number; seconds: number }>();
  const addExcl = (side: string, reason: string, seconds: number) => {
    const k = `${side}|${reason}`;
    const a = excl.get(k) ?? { count: 0, seconds: 0 };
    a.count += 1;
    a.seconds += seconds;
    excl.set(k, a);
  };
  const bucket = (month: string, type: "PROJECT_TIME" | "TICKET_TIME") => {
    byCompetence[month] ??= { PROJECT_TIME: zero(), TICKET_TIME: zero() };
    return byCompetence[month][type];
  };

  for (const id of ids) {
    const oldItem = oldById.get(id);
    const newItem = newById.get(id);
    const item = (newItem ?? oldItem) as CollectedTimeItem;
    const p = item.priced;
    const secs = p.workedSeconds + p.unclassifiedSeconds;
    const billableSecs = p.status === "BILLABLE" ? p.workedSeconds : 0;

    const cur = oldItem ? sideOf(oldItem, oldItem.startedAt, timezone) : null;
    const prop = newItem
      ? sideOf(newItem, competenceOf(newItem), timezone)
      : null;

    if (cur) {
      if (cur.amount != null) {
        const b = bucket(cur.competence, item.sourceType);
        b.currentCents += cur.amount;
        b.currentSeconds += billableSecs;
        totals.currentCents += cur.amount;
        totals.currentSeconds += billableSecs;
      } else if (cur.reason) addExcl("current", cur.reason, secs);
    }
    if (prop) {
      if (prop.amount != null) {
        const b = bucket(prop.competence, item.sourceType);
        b.proposedCents += prop.amount;
        b.proposedSeconds += billableSecs;
        totals.proposedCents += prop.amount;
        totals.proposedSeconds += billableSecs;
      } else if (prop.reason) addExcl("proposed", prop.reason, secs);
    }

    rows.push({
      entryId: item.entryId,
      taskId: item.taskId,
      sourceType: item.sourceType,
      executor: item.executor ?? "HUMAN",
      entryOrigin: item.entryOrigin ?? null,
      seconds: secs,
      sessionDay: dayKeyInZone(item.startedAt, timezone),
      projectPlanId: item.projectPlanId,
      ticketId: item.ticketId,
      ticketLabel: item.ticketLabel,
      ticketStatus: item.ticketStatus ?? null,
      clientId: item.clientId,
      rateCents: p.rateCents,
      rateSource: p.rateSource,
      currentAmountCents: cur?.amount ?? null,
      currentCompetence: cur?.competence ?? null,
      currentReason: cur?.reason ?? null,
      proposedAmountCents: prop?.amount ?? null,
      proposedCompetence: prop?.competence ?? null,
      proposedReason: prop?.reason ?? null,
      claimedRunId: item.claimedRunId,
    });
  }

  rows.sort(
    (a, b) =>
      a.sessionDay.localeCompare(b.sessionDay) ||
      a.entryId.localeCompare(b.entryId),
  );

  return {
    tenantId,
    space,
    from: input.from,
    to: input.to,
    timezone,
    rows,
    byCompetence,
    totals,
    exclusions: Array.from(excl, ([k, v]) => {
      const [side, reason] = k.split("|");
      return { side: side as "current" | "proposed", reason, ...v };
    }).sort((a, b) => a.side.localeCompare(b.side) || b.seconds - a.seconds),
    anomalies: await collectAnomalies(db, input, newItems),
  };
}

const MAX_LISTED = 200;

async function collectAnomalies(
  db: Db,
  input: DryRunInput,
  items: CollectedTimeItem[],
): Promise<DryRunReport["anomalies"]> {
  const { tenantId, space } = input;
  const inWindow = (d: Date) => d >= input.periodStart && d < input.periodEnd;
  const scoped = items.filter((i) => inWindow(i.startedAt));

  // HUMAN gravado por usuário-agente (chave de agente antes do F2.3).
  const creatorIds = [
    ...new Set(
      scoped
        .filter((i) => i.executor === "HUMAN" && i.createdById)
        .map((i) => i.createdById as string),
    ),
  ];
  const agents = creatorIds.length
    ? new Set(
        (
          await db.user.findMany({
            where: { id: { in: creatorIds }, kind: "AI" },
            select: { id: true },
          })
        ).map((u) => u.id),
      )
    : new Set<string>();

  // Sobreposição HUMAN × AI na mesma tarefa (intervalos reais).
  const taskIds = [...new Set(scoped.map((i) => i.taskId))];
  const overlaps: DryRunReport["anomalies"]["overlaps"] = [];
  if (taskIds.length) {
    const spans = await db.taskTimeEntry.findMany({
      where: {
        tenantId,
        space,
        taskId: { in: taskIds },
        executor: { in: ["HUMAN", "AI"] },
        startedAt: { gte: input.periodStart, lt: input.periodEnd },
      },
      select: {
        id: true,
        taskId: true,
        executor: true,
        startedAt: true,
        endedAt: true,
      },
      orderBy: { startedAt: "asc" },
    });
    const humans = spans.filter((s) => s.executor === "HUMAN");
    const ais = spans.filter((s) => s.executor === "AI");
    for (const h of humans) {
      for (const a of ais) {
        if (
          h.taskId === a.taskId &&
          h.startedAt < a.endedAt &&
          a.startedAt < h.endedAt
        ) {
          overlaps.push({
            taskId: h.taskId,
            humanEntryId: h.id,
            aiEntryId: a.id,
          });
        }
      }
    }
  }

  // Sessões em mais de um fechamento ativo.
  const entryIds = items.map((i) => i.entryId);
  const multiClaimed: string[] = [];
  if (entryIds.length) {
    const lines = await db.billingLine.groupBy({
      by: ["sourceId"],
      where: {
        tenantId,
        releasedAt: null,
        sourceType: { in: ["PROJECT_TIME", "TICKET_TIME"] },
        sourceId: { in: entryIds },
      },
      _count: { _all: true },
    });
    for (const l of lines) if (l._count._all > 1) multiClaimed.push(l.sourceId);
  }

  // Tarefas sem vínculo: sessões que nunca entram em cobrança.
  const unlinkedAgg = await db.taskTimeEntry.aggregate({
    where: {
      tenantId,
      space,
      executor: { in: ["HUMAN", "AI"] },
      startedAt: { gte: input.periodStart, lt: input.periodEnd },
      task: { ticketId: null, projectPlanId: null },
    },
    _count: { _all: true },
    _sum: { seconds: true },
  });

  // Duração × classificação (HUMAN): soma normal+extra deve igualar a
  // duração; classificada sem snapshot não é reclassificável numa correção.
  const classified = await db.taskTimeEntry.findMany({
    where: {
      tenantId,
      space,
      executor: "HUMAN",
      startedAt: { gte: input.periodStart, lt: input.periodEnd },
      regularSeconds: { not: null },
    },
    select: {
      id: true,
      seconds: true,
      regularSeconds: true,
      overtimeSeconds: true,
      scheduleSnapshot: true,
    },
  });
  const durationClassMismatch = classified
    .filter(
      (e) => (e.regularSeconds ?? 0) + (e.overtimeSeconds ?? 0) !== e.seconds,
    )
    .map((e) => e.id);
  const classifiedWithoutSnapshot = classified
    .filter((e) => !isScheduleSnapshot(e.scheduleSnapshot))
    .map((e) => e.id);

  const older = items.filter(
    (i) => i.startedAt < input.periodStart && !i.claimedRunId,
  );

  return {
    humanByAgent: scoped
      .filter(
        (i) =>
          i.executor === "HUMAN" && i.createdById && agents.has(i.createdById),
      )
      .map((i) => i.entryId),
    aiWithoutOrigin: scoped
      .filter((i) => i.executor === "AI" && i.entryOrigin !== "TIMER")
      .map((i) => i.entryId),
    closedTicketWithoutDate: [
      ...new Set(
        items
          .filter((i) => i.ticketStatus === "CLOSED" && !i.ticketClosedAt)
          .map((i) => i.ticketId as string),
      ),
    ],
    overlaps,
    multiClaimed,
    unlinked: {
      count: unlinkedAgg._count._all,
      seconds: unlinkedAgg._sum.seconds ?? 0,
    },
    olderSessionsIncluded: {
      count: older.length,
      seconds: older.reduce((s, i) => s + i.priced.workedSeconds, 0),
    },
    omittedByLookback: 0,
    durationClassMismatch: durationClassMismatch.slice(0, MAX_LISTED),
    classifiedWithoutSnapshot: classifiedWithoutSnapshot.slice(0, MAX_LISTED),
  };
}
