/**
 * Repositório da Jornada de Trabalho — agrega TaskTimeEntry do espaço ativo.
 * Toda a matemática (humano × assistido, por dia, por pessoa, por tarefa)
 * vive aqui; a UI apenas exibe o DTO pronto.
 */

import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { getActiveSpaceId } from "@/lib/spaces/server";
import { getSchedule, getSchedules } from "@/lib/usuarios/repository";
import { DEFAULT_TIMEZONE, defaultSchedule } from "@/lib/usuarios/schedule";
import { zonedTimeToUtc, dayKeyInZone } from "@/lib/usuarios/classify-hours";
import type { WorkScheduleDTO } from "@/lib/usuarios/types";
import { EXECUTORS, type Executor } from "@/lib/tarefas/types";
import {
  getWeeklyTargetProgressBatch,
  type WeeklyTargetProgress,
} from "./weeklyTarget";
import type {
  JornadaDTO,
  JornadaDay,
  JornadaTaskRow,
  JornadaSession,
  JornadaPersonTotal,
  ExecutorTotal,
} from "./types";

/** DTO top-level (Fase 9.2) quando não há UMA pessoa filtrada ("Todos os
 *  colaboradores") — ver nota em JornadaDTO. */
const NO_TARGET_PROGRESS: WeeklyTargetProgress = {
  weeklyTargetMinutes: null,
  workedWeekMinutes: 0,
  remainingMinutes: null,
  completionPercent: null,
  overtimeAgainstWeeklyTargetMinutes: null,
  targetStatus: "NO_TARGET",
};

const TENANT_ID = "leadforge";

/** Limite de sessões individuais devolvidas para revisão/correção — nunca
 *  usado para calcular totais/byUser/byDay (esses somam TODAS as entries do
 *  período, ver `inRangeEntries` abaixo). */
const SESSIONS_CAP = 150;

/**
 * Instrumentação de performance — só console, nunca persistida, nunca com
 * nome/e-mail/título de tarefa (só contagens e durações em ms). Sempre ativa
 * fora de produção; em produção só liga com `JORNADA_PERF_DEBUG=1` (opt-in
 * explícito, pra investigar a lentidão relatada sem virar log permanente).
 */
const PERF_DEBUG_ENABLED =
  process.env.NODE_ENV !== "production" ||
  process.env.JORNADA_PERF_DEBUG === "1";

function perfNow(): number {
  return PERF_DEBUG_ENABLED ? performance.now() : 0;
}

const HUMAN: Executor = "HUMAN";

/**
 * Cobre qualquer diferença de fuso IANA real (UTC-12 a UTC+14) entre o fuso
 * de referência usado pra montar a janela de busca e o fuso de QUALQUER
 * executor cuja entry caia nela. A query busca essa janela ALARGADA; o corte
 * exato em [fromDate,toDate] acontece depois, em memória, por pessoa (Fase
 * 9.1) — nunca a hora local do processo, que roda em UTC no container
 * enquanto a operação é America/Sao_Paulo (ver auditoria Fase 9.1).
 */
const TIMEZONE_WIDEN_MS = 26 * 60 * 60 * 1000;

function parseDateParts(dateStr: string): {
  year: number;
  month: number;
  day: number;
} {
  const [year, month, day] = dateStr.split("-").map(Number);
  return { year, month, day };
}

/** Dia seguinte a `dateStr` (YYYY-MM-DD) — aritmética pura de calendário em
 *  UTC, nunca a hora local do processo (mesmo problema que motivou trocar
 *  `dayKey`). */
function nextDateStr(dateStr: string): string {
  const { year, month, day } = parseDateParts(dateStr);
  const d = new Date(Date.UTC(year, month - 1, day + 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(
    d.getUTCDate(),
  ).padStart(2, "0")}`;
}

function zeroByExecutor(): Record<Executor, number> {
  return { HUMAN: 0, AI: 0, SYSTEM: 0, MONITORING: 0 };
}

type TimeEntryWithTask = Prisma.TaskTimeEntryGetPayload<{
  include: {
    task: { select: { title: true; status: true; estimatedMinutes: true } };
  };
}>;

/**
 * Análise do intervalo [from, to] (datas YYYY-MM-DD, inclusivas no dia
 * inteiro — no fuso da PESSOA, não do processo).
 *
 * `userId` agora filtra por `performedById` (quem EXECUTOU) — não mais
 * `createdById` (quem REGISTROU o lançamento, que num lançamento manual de
 * admin pode ser outra pessoa; Fase 9.1). `createdById` continua existindo
 * só como informação de auditoria em `sessions[].createdByName`.
 */
export async function getJornada(
  fromDate: string,
  toDate: string,
  userId?: string,
): Promise<JornadaDTO> {
  const perfStart = perfNow();
  const space = await getActiveSpaceId();

  // Schedule da pessoa filtrada (relatório individual) — usado pro fuso de
  // referência da busca E pra meta semanal (Fase 9.2) dela no topo do DTO.
  // Em "Todos os colaboradores" (sem userId) não há UMA pessoa: o fuso de
  // referência cai no default do sistema (cada entry é reclassificada pelo
  // fuso do PRÓPRIO executor mais abaixo) e a meta semanal do topo fica
  // NO_TARGET — o resumo por pessoa vem de `byUser` mais adiante.
  const individualSchedule = userId ? await getSchedule(userId, space) : null;
  const referenceTimezone = individualSchedule?.timezone ?? DEFAULT_TIMEZONE;

  const { year: fy, month: fm, day: fd } = parseDateParts(fromDate);
  const { year: ty, month: tm, day: td } = parseDateParts(nextDateStr(toDate));
  const referenceStart = zonedTimeToUtc(fy, fm, fd, 0, referenceTimezone);
  const referenceEndExclusive = zonedTimeToUtc(
    ty,
    tm,
    td,
    0,
    referenceTimezone,
  );

  const where: Prisma.TaskTimeEntryWhereInput = {
    tenantId: TENANT_ID,
    space,
    startedAt: {
      gte: new Date(referenceStart.getTime() - TIMEZONE_WIDEN_MS),
      lt: new Date(referenceEndExclusive.getTime() + TIMEZONE_WIDEN_MS),
    },
    ...(userId ? { performedById: userId } : {}),
  };

  const entries = await prisma.taskTimeEntry.findMany({
    where,
    orderBy: { startedAt: "asc" },
    include: {
      task: { select: { title: true, status: true, estimatedMinutes: true } },
    },
  });
  const perfAfterMainQuery = perfNow();

  // Schedule por executor HUMAN (Fase 9.1 fuso + Fase 9.2 meta semanal) — 1
  // lookup por PESSOA DISTINTA, nunca por entry (sem N+1). AI/SYSTEM/
  // MONITORING (performedById nulo) e histórico HUMAN sem performedById
  // usam o fuso default: não têm WorkSchedule própria identificável.
  const distinctPerformerIds = [
    ...new Set(
      entries
        .map((e) => e.performedById)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const performerSchedules = new Map<string, WorkScheduleDTO>();
  if (individualSchedule && userId)
    performerSchedules.set(userId, individualSchedule);
  const missingScheduleIds = distinctPerformerIds.filter(
    (id) => !performerSchedules.has(id),
  );
  if (missingScheduleIds.length) {
    // Perf: 1 `findMany` para todo mundo (era 1 `getSchedule` por pessoa).
    const batch = await getSchedules(missingScheduleIds, space);
    for (const [id, schedule] of batch) performerSchedules.set(id, schedule);
  }
  const perfAfterScheduleBatch = perfNow();
  function timezoneFor(e: TimeEntryWithTask): string {
    if (e.performedById) {
      return (
        performerSchedules.get(e.performedById)?.timezone ?? DEFAULT_TIMEZONE
      );
    }
    return DEFAULT_TIMEZONE;
  }

  // Corte exato [fromDate,toDate] no fuso de QUEM executou cada entry — a
  // janela ampla da query só evitou perder linha por causa da diferença de
  // fuso; aqui cada uma é classificada (e pode ser descartada) pelo dia
  // local de verdade. Base de TODOS os agregados abaixo (totais/byUser/
  // byDay/byTask) — a lista `sessions` exibida (capada em 150) é derivada
  // DESTE mesmo conjunto filtrado, nunca o contrário.
  const inRangeEntries = entries
    .map((e) => ({
      entry: e,
      dayKey: dayKeyInZone(e.startedAt, timezoneFor(e)),
    }))
    .filter(({ dayKey }) => dayKey >= fromDate && dayKey <= toDate);

  // ---- Acumuladores ----
  const execTotals: Record<Executor, { seconds: number; sessions: number }> = {
    HUMAN: { seconds: 0, sessions: 0 },
    AI: { seconds: 0, sessions: 0 },
    SYSTEM: { seconds: 0, sessions: 0 },
    MONITORING: { seconds: 0, sessions: 0 },
  };
  const dayMap = new Map<string, JornadaDay>();
  const taskMap = new Map<string, JornadaTaskRow>();
  const humanDays = new Set<string>();
  interface PersonAcc {
    totalSeconds: number;
    regularSeconds: number;
    overtimeSeconds: number;
    unclassifiedSeconds: number;
    taskIds: Set<string>;
    sessionCount: number;
  }
  const personMap = new Map<string, PersonAcc>();
  let humanRegularSeconds = 0;
  let humanOvertimeSeconds = 0;
  let humanUnclassifiedSeconds = 0;

  // Zero-fill dos dias do intervalo pedido — aritmética pura de calendário
  // (YYYY-MM-DD → próximo dia), nunca depende de fuso: é só "todo dia entre
  // from e to", independente de quem trabalhou nele.
  for (let cursor = fromDate; cursor <= toDate; cursor = nextDateStr(cursor)) {
    const { day } = parseDateParts(cursor);
    dayMap.set(cursor, {
      date: cursor,
      day,
      humanSeconds: 0,
      assistedSeconds: 0,
      totalSeconds: 0,
    });
  }

  for (const { entry: e, dayKey: key } of inRangeEntries) {
    const ex = e.executor as Executor;
    const isHuman = ex === HUMAN;

    execTotals[ex].seconds += e.seconds;
    execTotals[ex].sessions += 1;

    const dp = dayMap.get(key);
    if (dp) {
      dp.totalSeconds += e.seconds;
      if (isHuman) dp.humanSeconds += e.seconds;
      else dp.assistedSeconds += e.seconds;
    }
    if (isHuman && e.seconds > 0) humanDays.add(key);
    if (isHuman) {
      // Fase 8.5: null em qualquer um dos dois = "não classificado" (nunca
      // recalculado com a WorkSchedule atual — ver nota no schema).
      if (e.regularSeconds != null && e.overtimeSeconds != null) {
        humanRegularSeconds += e.regularSeconds;
        humanOvertimeSeconds += e.overtimeSeconds;
      } else {
        humanUnclassifiedSeconds += e.seconds;
      }
    }

    // byUser (Fase 9.1) — só quem de fato EXECUTOU (HUMAN com performedById
    // resolvido). Histórico HUMAN sem performedById entra nos totais gerais
    // acima mas não é atribuível a ninguém aqui (não existe herói a inventar).
    if (isHuman && e.performedById) {
      let person = personMap.get(e.performedById);
      if (!person) {
        person = {
          totalSeconds: 0,
          regularSeconds: 0,
          overtimeSeconds: 0,
          unclassifiedSeconds: 0,
          taskIds: new Set(),
          sessionCount: 0,
        };
        personMap.set(e.performedById, person);
      }
      person.totalSeconds += e.seconds;
      if (e.regularSeconds != null && e.overtimeSeconds != null) {
        person.regularSeconds += e.regularSeconds;
        person.overtimeSeconds += e.overtimeSeconds;
      } else {
        person.unclassifiedSeconds += e.seconds;
      }
      person.taskIds.add(e.taskId);
      person.sessionCount += 1;
    }

    let row = taskMap.get(e.taskId);
    if (!row) {
      row = {
        taskId: e.taskId,
        title: e.task?.title ?? "Tarefa",
        status: e.task?.status ?? "TODO",
        estimatedMinutes: e.task?.estimatedMinutes ?? null,
        seconds: 0,
        byExecutor: zeroByExecutor(),
      };
      taskMap.set(e.taskId, row);
    }
    row.seconds += e.seconds;
    row.byExecutor[ex] += e.seconds;
  }

  const byExecutor: ExecutorTotal[] = EXECUTORS.map((ex) => ({
    executor: ex,
    seconds: execTotals[ex].seconds,
    sessions: execTotals[ex].sessions,
  }));

  const humanSeconds = execTotals.HUMAN.seconds;
  const totalSeconds =
    execTotals.HUMAN.seconds +
    execTotals.AI.seconds +
    execTotals.SYSTEM.seconds +
    execTotals.MONITORING.seconds;
  const assistedSeconds = totalSeconds - humanSeconds;

  const byTask = Array.from(taskMap.values()).sort(
    (a, b) => b.seconds - a.seconds,
  );

  const estimatedSeconds = byTask.reduce(
    (acc, t) => acc + (t.estimatedMinutes ?? 0) * 60,
    0,
  );

  const byDay = Array.from(dayMap.values()).sort((a, b) =>
    a.date.localeCompare(b.date),
  );

  // Nomes de quem executou/registrou (Fase 8.7/9.1 — UI/relatório) — batch,
  // mesmo padrão de clientName/assigneeName em lib/tarefas/repository.ts
  // (nunca N+1 por sessão). Cobre tanto `sessions[].performedByName` quanto
  // `byUser[].name` (mesmo mapa, uma query só).
  const entryUserIds = [
    ...new Set(
      inRangeEntries
        .flatMap(({ entry: e }) => [e.performedById, e.createdById])
        .filter(Boolean),
    ),
  ] as string[];
  const entryUsers = entryUserIds.length
    ? await prisma.user.findMany({
        where: { id: { in: entryUserIds } },
        select: { id: true, name: true },
      })
    : [];
  const userNameById = new Map(entryUsers.map((u) => [u.id, u.name]));

  // Meta semanal por pessoa (Fase 9.2) — 1 (ou poucas, se houver fusos
  // diferentes) query(s) agregada(s) para TODAS as pessoas de byUser de uma
  // vez (perf: antes, 1 `aggregate` isolado por pessoa), sempre pela
  // WorkSchedule DELA (sempre performedById + space, nunca a de quem filtrou
  // o relatório). Inclui também `userId` (relatório individual) quando ele
  // não tem entries no período — evita uma 2ª chamada isolada logo abaixo.
  const personIds = Array.from(personMap.keys());
  const progressTargets = new Map<string, WorkScheduleDTO>();
  for (const uid of personIds) {
    progressTargets.set(
      uid,
      performerSchedules.get(uid) ?? defaultSchedule(uid, space),
    );
  }
  if (userId && individualSchedule && !progressTargets.has(userId)) {
    progressTargets.set(userId, individualSchedule);
  }
  const personProgress = await getWeeklyTargetProgressBatch(prisma, {
    tenantId: TENANT_ID,
    space,
    people: Array.from(progressTargets, ([uid, schedule]) => ({
      userId: uid,
      schedule,
    })),
  });
  const perfAfterWeeklyProgress = perfNow();

  const byUser: JornadaPersonTotal[] = Array.from(personMap.entries())
    .map(([uid, p]) => ({
      userId: uid,
      name: userNameById.get(uid) ?? "Usuário",
      totalSeconds: p.totalSeconds,
      regularSeconds: p.regularSeconds,
      overtimeSeconds: p.overtimeSeconds,
      unclassifiedSeconds: p.unclassifiedSeconds,
      taskCount: p.taskIds.size,
      sessionCount: p.sessionCount,
      ...(personProgress.get(uid) ?? NO_TARGET_PROGRESS),
    }))
    .sort((a, b) => b.totalSeconds - a.totalSeconds);

  // Meta semanal do topo do DTO (Fase 9.2) — só existe UMA pessoa quando
  // `userId` foi passado (relatório individual); em "Todos os colaboradores"
  // fica NO_TARGET (ver doc de JornadaDTO). `progressTargets` sempre incluiu
  // `userId` neste caso (ver acima), então `personProgress` já tem o
  // resultado — nunca dispara uma query extra aqui.
  let weeklyTargetProgress = NO_TARGET_PROGRESS;
  if (userId && individualSchedule) {
    weeklyTargetProgress = personProgress.get(userId) ?? NO_TARGET_PROGRESS;
  }

  // Sessões individuais (mais novas primeiro) para revisão/correção na UI —
  // SEMPRE derivadas de `inRangeEntries` (já cortado por dia local), nunca
  // da busca ampla bruta.
  const sessions: JornadaSession[] = inRangeEntries
    .map(({ entry: e }) => e)
    .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
    .slice(0, SESSIONS_CAP)
    .map((e) => {
      const performedByName = e.performedById
        ? (userNameById.get(e.performedById) ?? null)
        : null;
      const createdByName = e.createdById
        ? (userNameById.get(e.createdById) ?? null)
        : null;
      return {
        id: e.id,
        taskId: e.taskId,
        taskTitle: e.task?.title ?? "Tarefa",
        executor: e.executor as Executor,
        startedAt: e.startedAt.toISOString(),
        endedAt: e.endedAt.toISOString(),
        seconds: e.seconds,
        autoStopped: e.autoStopped,
        edited: e.editedAt != null,
        editReason: e.editReason,
        regularSeconds: e.regularSeconds,
        overtimeSeconds: e.overtimeSeconds,
        origin: e.origin,
        performedById: e.performedById,
        performedByName,
        // "Quando relevante" (briefing) = alguém registrou por outra pessoa —
        // esconde quando é a mesma (o comum: cada um lança/timer a própria hora).
        createdByName:
          createdByName && createdByName !== performedByName
            ? createdByName
            : null,
      };
    });

  if (PERF_DEBUG_ENABLED) {
    const perfEnd = perfNow();
    // Só contagens e durações — nunca nome, e-mail, título de tarefa ou id.
    console.debug("[jornada:perf]", {
      totalMs: Math.round(perfEnd - perfStart),
      // Inclui getActiveSpaceId()+getSchedule() da pessoa filtrada (quando
      // houver) além do findMany principal — separar isso exigiria mais um
      // marcador só pra um custo desprezível perto do resto.
      dbMainQueryMs: Math.round(perfAfterMainQuery - perfStart),
      scheduleBatchMs: Math.round(perfAfterScheduleBatch - perfAfterMainQuery),
      weeklyProgressMs: Math.round(
        perfAfterWeeklyProgress - perfAfterScheduleBatch,
      ),
      dtoAssemblyMs: Math.round(perfEnd - perfAfterWeeklyProgress),
      entryCount: entries.length,
      distinctPerformers: distinctPerformerIds.length,
      scheduleBatchSize: missingScheduleIds.length,
      weeklyProgressPeople: progressTargets.size,
    });
  }

  return {
    ...weeklyTargetProgress,
    from: fromDate,
    to: toDate,
    totalSeconds,
    humanSeconds,
    humanRegularSeconds,
    humanOvertimeSeconds,
    humanUnclassifiedSeconds,
    assistedSeconds,
    estimatedSeconds,
    byExecutor,
    byUser,
    byDay,
    byTask,
    sessions,
    taskCount: byTask.length,
    sessionCount: inRangeEntries.length,
    daysWithWork: humanDays.size,
  };
}
