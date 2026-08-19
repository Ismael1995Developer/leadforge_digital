/**
 * Repositório da Jornada de Trabalho — agrega TaskTimeEntry do espaço ativo.
 * Toda a matemática (humano × assistido, por dia, por tarefa) vive aqui; a UI
 * apenas exibe o DTO pronto.
 */

import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { getActiveSpaceId } from "@/lib/spaces/server";
import { EXECUTORS, type Executor } from "@/lib/tarefas/types";
import type {
  JornadaDTO,
  JornadaDay,
  JornadaTaskRow,
  JornadaSession,
  ExecutorTotal,
} from "./types";

const TENANT_ID = "leadforge";

/** Limite de sessões individuais devolvidas para revisão/correção. */
const SESSIONS_CAP = 150;

const HUMAN: Executor = "HUMAN";

/** Chave de dia local YYYY-MM-DD (alinha com a forma como o usuário enxerga o dia). */
function dayKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function zeroByExecutor(): Record<Executor, number> {
  return { HUMAN: 0, AI: 0, SYSTEM: 0, MONITORING: 0 };
}

/**
 * Análise do intervalo [from, to] (datas YYYY-MM-DD, inclusivas no dia inteiro).
 */
export async function getJornada(
  fromDate: string,
  toDate: string,
  userId?: string,
): Promise<JornadaDTO> {
  const space = await getActiveSpaceId();

  const start = new Date(`${fromDate}T00:00:00`);
  const endExclusive = new Date(`${toDate}T00:00:00`);
  endExclusive.setDate(endExclusive.getDate() + 1); // inclui o dia "to" inteiro

  const where: Prisma.TaskTimeEntryWhereInput = {
    tenantId: TENANT_ID,
    space,
    startedAt: { gte: start, lt: endExclusive },
    ...(userId ? { createdById: userId } : {}),
  };

  const entries = await prisma.taskTimeEntry.findMany({
    where,
    orderBy: { startedAt: "asc" },
    include: {
      task: { select: { title: true, status: true, estimatedMinutes: true } },
    },
  });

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
  let humanRegularSeconds = 0;
  let humanOvertimeSeconds = 0;
  let humanUnclassifiedSeconds = 0;

  // Pré-preenche os dias do intervalo (zero-fill) para o gráfico não ter buracos.
  for (let d = new Date(start); d < endExclusive; d.setDate(d.getDate() + 1)) {
    const key = dayKey(d);
    dayMap.set(key, {
      date: key,
      day: d.getDate(),
      humanSeconds: 0,
      assistedSeconds: 0,
      totalSeconds: 0,
    });
  }

  for (const e of entries) {
    const ex = e.executor as Executor;
    const isHuman = ex === HUMAN;

    execTotals[ex].seconds += e.seconds;
    execTotals[ex].sessions += 1;

    const key = dayKey(new Date(e.startedAt));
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

  // Nomes de quem executou/registrou (Fase 8.7 — UI de lançamento/correção
  // manual) — batch, mesmo padrão de clientName/assigneeName em
  // lib/tarefas/repository.ts (nunca N+1 por sessão).
  const entryUserIds = [
    ...new Set(
      entries.flatMap((e) => [e.performedById, e.createdById]).filter(Boolean),
    ),
  ] as string[];
  const entryUsers = entryUserIds.length
    ? await prisma.user.findMany({
        where: { id: { in: entryUserIds } },
        select: { id: true, name: true },
      })
    : [];
  const userNameById = new Map(entryUsers.map((u) => [u.id, u.name]));

  // Sessões individuais (mais novas primeiro) para revisão/correção na UI.
  const sessions: JornadaSession[] = [...entries]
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

  return {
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
    byDay,
    byTask,
    sessions,
    taskCount: byTask.length,
    sessionCount: entries.length,
    daysWithWork: humanDays.size,
  };
}
