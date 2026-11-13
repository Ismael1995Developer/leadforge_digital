/**
 * Lembretes de meta semanal (Fase 9.2) — reaproveita a Central de
 * Notificações (`createNotificationIfAbsent`, lib/notificacoes) e o critério
 * de "colaborador do Space" já usado pelo monitor de atividade (Fase 10,
 * `usersWithSpaceAccess`, exportado de lib/tarefas/activity-monitor.ts).
 * Não é um sistema paralelo: mesmo padrão de idempotência via índice único
 * `tenantId+dedupKey` (ON CONFLICT DO NOTHING; `created: false` = "já
 * notificado", nunca um "check antes de gravar" em código).
 *
 * Diferença chave pro monitor de atividade: lá existe um estado próprio
 * (`UserActivityAlert`, IDLE→REMINDED) porque a ausência é um relógio que
 * precisa ser lembrado entre varreduras. Aqui não — cada condição (abaixo da
 * meta, sem hora hoje, fim de semana com saldo, meta batida/excedida) é
 * RECOMPUTADA a cada varredura a partir de TaskTimeEntry + WorkSchedule; só o
 * dedupKey evita notificar duas vezes o mesmo período.
 *
 * Timezone sempre da WorkSchedule da PRÓPRIA pessoa (nunca o fuso do host).
 */

import { prisma } from "@backend/lib/prisma";
import { Prisma } from "@prisma/client";
import { SPACE_IDS, type SpaceId } from "@backend/lib/spaces/config";
import { getSchedule } from "@backend/lib/usuarios/repository";
import { hmToMinutes } from "@backend/lib/usuarios/schedule";
import {
  zonedDate,
  zonedTimeToUtc,
} from "@backend/lib/usuarios/classify-hours";
import { usersWithSpaceAccess } from "@backend/lib/tarefas/activity-monitor";
import { logWarn, logError } from "@backend/lib/observability/logger";
import { createNotificationIfAbsent } from "@backend/lib/notificacoes/repository";
import {
  isNotificationEnabled,
  loadNotificationPreferences,
} from "@backend/lib/notificacoes/preferences";
import { fmtDuration } from "@backend/lib/tarefas/time";
import {
  computeWeekBoundsInZone,
  classifyWeeklyProgress,
  lastWorkWeekday,
} from "./weeklyTarget";

const TENANT_ID = "leadforge";

/** Categoria de preferência de todos os eventos `weekly_target.*`. */
const WEEKLY_TARGET_CATEGORY = "weekly_target" as const;

export const WEEKLY_TARGET_NO_HOURS_TODAY_EVENT =
  "weekly_target.no_hours_today" as const;
export const WEEKLY_TARGET_BELOW_PACE_EVENT =
  "weekly_target.below_pace" as const;
export const WEEKLY_TARGET_END_OF_WEEK_REMAINING_EVENT =
  "weekly_target.end_of_week_remaining" as const;
export const WEEKLY_TARGET_COMPLETED_EVENT = "weekly_target.completed" as const;
export const WEEKLY_TARGET_EXCEEDED_EVENT = "weekly_target.exceeded" as const;

/**
 * Chave de idempotência: `tipo:userId:space:período`. Pra `NO_HOURS_TODAY` o
 * "período" é o DIA (a condição é diária, por natureza — cada dia sem hora é
 * um alerta novo); pros demais tipos é a SEGUNDA-feira da semana (a condição
 * é semanal — só faz sentido notificar uma vez por semana). "não enviar
 * repetidamente o mesmo alerta" é garantido pelo índice único
 * `tenantId+dedupKey` no banco, não por uma checagem em código.
 */
function buildWeeklyTargetDedupKey(
  type: string,
  userId: string,
  space: SpaceId,
  periodKey: string,
): string {
  return `${type}:${userId}:${space}:${periodKey}`;
}

function fmtMinutes(minutes: number): string {
  return fmtDuration(minutes * 60);
}

async function tryNotify(
  type: string,
  userId: string,
  space: SpaceId,
  periodKey: string,
  title: string,
  message: string,
  metadata: Record<string, unknown>,
): Promise<boolean> {
  const dedupKey = buildWeeklyTargetDedupKey(type, userId, space, periodKey);
  try {
    // `created: false` = já notificado neste período — idempotência via
    // índice único (ON CONFLICT DO NOTHING), sem erro no banco (Bug-027).
    const { created } = await createNotificationIfAbsent(prisma, {
      space,
      userId,
      type,
      title,
      message,
      metadata,
      dedupKey,
    });
    return created;
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      // Rede de segurança: mesmo significado de `created: false`.
      return false;
    }
    await logError({
      scope: "jornada",
      action: "weekly-target-monitor",
      message: `Falha ao criar notificação ${type}.`,
      space,
      userId,
      error: err,
    });
    return false;
  }
}

export interface WeeklyTargetMonitorOutcome {
  userId: string;
  space: SpaceId;
  /** Tipos de evento que geraram notificação NOVA nesta varredura (não
   *  inclui os que já existiam — ver idempotência acima). */
  notified: string[];
}

/**
 * Avalia UM colaborador em UM Space. Nunca lança por regra de negócio — só
 * por falha técnica isolada de UM tipo de notificação (capturada em
 * `tryNotify`, nunca propagada); o caller isola falhas entre USUÁRIOS via
 * Promise.allSettled (mesma Regra 5 do monitor de atividade). Exportada pra
 * ser testável direto, sem depender do dataset inteiro do Postgres de dev.
 */
export async function evaluateUserWeeklyTarget(
  userId: string,
  space: SpaceId,
  now: Date,
  /** Preferência "Metas semanais", já resolvida em lote pela varredura. */
  opts: { enabled?: boolean } = {},
): Promise<WeeklyTargetMonitorOutcome> {
  const notified: string[] = [];

  // Desligada pelo usuário: nada é calculado nem criado.
  const enabled =
    opts.enabled ??
    (await isNotificationEnabled(TENANT_ID, userId, WEEKLY_TARGET_CATEGORY));
  if (!enabled) return { userId, space, notified };

  const schedule = await getSchedule(userId, space);

  // Sem meta configurada: nada neste módulo se aplica (Fase 9.2 é
  // especificamente sobre acompanhar meta semanal — o monitor de ausência
  // geral, Fase 10, continua cobrindo todo mundo independente de meta).
  if (schedule.weeklyTargetMinutes == null) {
    return { userId, space, notified };
  }

  const { weekStart, weekEndExclusive, daysSinceMonday } =
    computeWeekBoundsInZone(now, schedule.timezone);
  const mondayLocal = zonedDate(weekStart, schedule.timezone);
  const mondayKey = `${mondayLocal.year}-${String(mondayLocal.month).padStart(2, "0")}-${String(mondayLocal.day).padStart(2, "0")}`;

  const weekAgg = await prisma.taskTimeEntry.aggregate({
    where: {
      tenantId: TENANT_ID,
      space,
      performedById: userId,
      executor: "HUMAN",
      startedAt: { gte: weekStart, lt: weekEndExclusive },
    },
    _sum: { seconds: true },
  });
  const workedWeekMinutes = Math.round((weekAgg._sum.seconds ?? 0) / 60);

  const progress = classifyWeeklyProgress({
    weeklyTargetMinutes: schedule.weeklyTargetMinutes,
    workedWeekMinutes,
    workDays: schedule.workDays,
    daysSinceMonday,
  });

  const todayLocal = zonedDate(now, schedule.timezone);
  const todayKey = `${todayLocal.year}-${String(todayLocal.month).padStart(2, "0")}-${String(todayLocal.day).padStart(2, "0")}`;
  const isWorkday = schedule.workDays.includes(todayLocal.weekday);

  if (isWorkday) {
    const workEndMin = hmToMinutes(schedule.workEnd);
    const pastWorkEndToday =
      Number.isFinite(workEndMin) &&
      now >=
        zonedTimeToUtc(
          todayLocal.year,
          todayLocal.month,
          todayLocal.day,
          workEndMin,
          schedule.timezone,
        );

    if (pastWorkEndToday) {
      const dayStart = zonedTimeToUtc(
        todayLocal.year,
        todayLocal.month,
        todayLocal.day,
        0,
        schedule.timezone,
      );
      const dayEndExclusive = zonedTimeToUtc(
        todayLocal.year,
        todayLocal.month,
        todayLocal.day + 1,
        0,
        schedule.timezone,
      );
      const dayAgg = await prisma.taskTimeEntry.aggregate({
        where: {
          tenantId: TENANT_ID,
          space,
          performedById: userId,
          executor: "HUMAN",
          startedAt: { gte: dayStart, lt: dayEndExclusive },
        },
        _sum: { seconds: true },
      });
      const workedTodaySeconds = dayAgg._sum.seconds ?? 0;

      if (workedTodaySeconds === 0) {
        const created = await tryNotify(
          WEEKLY_TARGET_NO_HOURS_TODAY_EVENT,
          userId,
          space,
          todayKey,
          "Sem horas registradas hoje",
          "Hoje é um dia útil da sua jornada e ainda não há tempo registrado.",
          { weeklyTargetMinutes: schedule.weeklyTargetMinutes },
        );
        if (created) notified.push(WEEKLY_TARGET_NO_HOURS_TODAY_EVENT);
      }

      // "Sexta-feira" generalizado pro ÚLTIMO dia de trabalho configurado da
      // semana (Mon..Sun) — pra Seg-Sex é sempre sexta; pra grades diferentes
      // (ex.: Ter-Sáb), é o último dia de fato.
      if (
        lastWorkWeekday(schedule.workDays) === todayLocal.weekday &&
        progress.remainingMinutes != null &&
        progress.remainingMinutes > 0
      ) {
        const created = await tryNotify(
          WEEKLY_TARGET_END_OF_WEEK_REMAINING_EVENT,
          userId,
          space,
          mondayKey,
          "Fim da semana de trabalho com horas restantes",
          `Faltam ${fmtMinutes(progress.remainingMinutes)} pra bater sua meta semanal.`,
          { remainingMinutes: progress.remainingMinutes },
        );
        if (created) notified.push(WEEKLY_TARGET_END_OF_WEEK_REMAINING_EVENT);
      }
    }
  }

  if (progress.targetStatus === "BELOW") {
    const created = await tryNotify(
      WEEKLY_TARGET_BELOW_PACE_EVENT,
      userId,
      space,
      mondayKey,
      "Progresso semanal abaixo do esperado",
      `Você está com ${progress.completionPercent}% da meta semanal — abaixo do ritmo esperado pra esta altura da semana.`,
      { completionPercent: progress.completionPercent },
    );
    if (created) notified.push(WEEKLY_TARGET_BELOW_PACE_EVENT);
  } else if (progress.targetStatus === "COMPLETED") {
    const created = await tryNotify(
      WEEKLY_TARGET_COMPLETED_EVENT,
      userId,
      space,
      mondayKey,
      "Meta semanal concluída",
      "Você bateu sua meta semanal de horas.",
      {},
    );
    if (created) notified.push(WEEKLY_TARGET_COMPLETED_EVENT);
  } else if (progress.targetStatus === "EXCEEDED") {
    const created = await tryNotify(
      WEEKLY_TARGET_EXCEEDED_EVENT,
      userId,
      space,
      mondayKey,
      "Meta semanal excedida",
      `Você já passou da meta semanal em ${fmtMinutes(progress.overtimeAgainstWeeklyTargetMinutes ?? 0)}.`,
      { overtimeMinutes: progress.overtimeAgainstWeeklyTargetMinutes },
    );
    if (created) notified.push(WEEKLY_TARGET_EXCEEDED_EVENT);
  }

  return { userId, space, notified };
}

export interface WeeklyTargetSweepResult {
  checked: number;
  notificationsSent: number;
  errors: string[];
}

/**
 * Varre todos os Spaces/colaboradores — mesma arquitetura de resiliência do
 * monitor de atividade (Fase 10): falha do LOTE de um Space não impede os
 * demais; falha isolada de 1 usuário (Promise.allSettled) não impede os
 * demais usuários do mesmo Space.
 */
export async function runWeeklyTargetMonitorSweep(
  now: Date = new Date(),
): Promise<WeeklyTargetSweepResult> {
  const result: WeeklyTargetSweepResult = {
    checked: 0,
    notificationsSent: 0,
    errors: [],
  };

  for (const space of SPACE_IDS) {
    try {
      const users = await usersWithSpaceAccess(space);
      // Preferências do lote em UMA consulta (sem N+1 por usuário).
      const prefs = await loadNotificationPreferences(
        TENANT_ID,
        users.map((u) => u.id),
        [WEEKLY_TARGET_CATEGORY],
      );
      const settled = await Promise.allSettled(
        users.map((u) =>
          evaluateUserWeeklyTarget(u.id, space, now, {
            enabled: prefs.get(u.id)?.get(WEEKLY_TARGET_CATEGORY) ?? true,
          }),
        ),
      );

      for (let i = 0; i < settled.length; i++) {
        const outcome = settled[i];
        result.checked++;
        if (outcome.status === "fulfilled") {
          result.notificationsSent += outcome.value.notified.length;
        } else {
          const userId = users[i].id;
          result.errors.push(`usuário ${userId} (${space}): ${outcome.reason}`);
          await logWarn({
            scope: "jornada",
            action: "weekly-target-monitor",
            message:
              "Falha ao avaliar meta semanal de um colaborador — os demais continuam.",
            space,
            userId,
            error: outcome.reason,
          });
        }
      }
    } catch (err) {
      result.errors.push(
        `espaço ${space}: ${err instanceof Error ? err.message : String(err)}`,
      );
      await logError({
        scope: "jornada",
        action: "weekly-target-monitor",
        message: `Falha ao processar o monitor de meta semanal do espaço ${space}.`,
        space,
        error: err,
      });
    }
  }

  return result;
}
