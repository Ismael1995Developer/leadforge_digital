/**
 * Lembrete diário de tarefas atrasadas — varre tarefas com `dueDate` vencido
 * e status ainda ativo (fora de `inactiveStatuses` do Space) e cria UMA
 * notificação por tarefa por dia via a Central de Notificações
 * (lib/notificacoes), reaproveitando o mesmo padrão de dedupKey por período
 * já usado em activity-monitor.ts/weeklyTargetMonitor.ts: a chave
 * `task.overdue:<taskId>:<YYYY-MM-DD>` mais o índice único
 * `(tenantId, dedupKey)` no banco garante "no máximo 1x por tarefa por dia",
 * sem precisar de tabela de estado nova — a própria `Task.dueDate` já é a
 * "âncora" (diferente do activity-monitor, que precisa lembrar `idleSince`
 * entre varreduras).
 *
 * Escopo desta fase: só o Space MyFamily (`TARGET_SPACES`) — o pedido
 * original é específico deste espaço. A query já respeita space/tenant/
 * status por Space (mesmo padrão de lib/dashboard/repository.ts), então
 * estender para outros Spaces no futuro é só adicionar o id em
 * `TARGET_SPACES`.
 *
 * Fronteira do dia calculada no fuso da operação (`DEFAULT_TIMEZONE`,
 * America/Sao_Paulo — lib/usuarios/schedule.ts), nunca no fuso do processo:
 * o container roda em UTC (Back_end/infra/docker/Dockerfile não define TZ), então usar
 * meia-noite do SERVIDOR marcaria tarefa como atrasada até 3h mais cedo do
 * que o esperado em SP, e a dedupKey por dia viraria no horário errado.
 * Mesma técnica já usada por classify-hours.ts (zonedTimeToUtc/dayKeyInZone)
 * pra jornada/cronômetro — reaproveitada aqui em vez de recalculada.
 */

import { prisma } from "@backend/lib/prisma";
import { Prisma } from "@prisma/client";
import { getSpace, type SpaceId } from "@backend/lib/spaces/config";
import { DEFAULT_TIMEZONE } from "@backend/lib/usuarios/schedule";
import {
  dayKeyInZone,
  zonedDate,
  zonedTimeToUtc,
} from "@backend/lib/usuarios/classify-hours";
import { logWarn, logError, logInfo } from "@backend/lib/observability/logger";
import { createNotificationIfAbsent } from "@backend/lib/notificacoes/repository";
import {
  isNotificationEnabled,
  loadNotificationPreferences,
} from "@backend/lib/notificacoes/preferences";

const TENANT_ID = "leadforge";

/** Espaços cobertos por esta varredura — só MyFamily nesta fase (ver topo do arquivo). */
const TARGET_SPACES: SpaceId[] = ["myfamily"];

export const TASK_OVERDUE_EVENT = "task.overdue" as const;

/** Meia-noite (00:00) do dia local de `now` em `DEFAULT_TIMEZONE`, como
 *  instante UTC — a fronteira de "atrasada" e a âncora da dedupKey do dia. */
function operationalStartOfDay(now: Date): Date {
  const { year, month, day } = zonedDate(now, DEFAULT_TIMEZONE);
  return zonedTimeToUtc(year, month, day, 0, DEFAULT_TIMEZONE);
}

/** Chave de idempotência: mesma tarefa, mesmo dia LOCAL (SP), nunca 2
 *  notificações — garantido pelo índice único `tenantId+dedupKey` no banco,
 *  não só aqui. */
function buildOverdueDedupKey(taskId: string, today: Date): string {
  return `${TASK_OVERDUE_EVENT}:${taskId}:${dayKeyInZone(today, DEFAULT_TIMEZONE)}`;
}

function daysLate(dueDate: Date, today: Date): number {
  return Math.max(
    1,
    Math.round((today.getTime() - dueDate.getTime()) / 86_400_000),
  );
}

type OverdueTask = {
  id: string;
  title: string;
  space: string;
  assigneeId: string | null;
  dueDate: Date | null;
};

export type OverdueOutcome =
  | "NOTIFIED"
  | "ALREADY_NOTIFIED"
  | "SKIPPED_NO_ASSIGNEE"
  | "SKIPPED_DISABLED";

export interface OverdueReminderResult {
  checked: number;
  notified: number;
  alreadyNotifiedToday: number;
  skippedNoAssignee: number;
  /** Responsável que desligou "Tarefas atrasadas": nada é criado. */
  skippedDisabled: number;
  errors: string[];
}

/**
 * Avalia UMA tarefa atrasada — cria a notificação (idempotente via
 * dedupKey) ou confirma que já foi notificada hoje. Nunca lança por regra de
 * negócio, só por falha técnica real (erro de banco que não seja o P2002
 * esperado da dedup); o caller isola via Promise.allSettled (falha de 1
 * tarefa não pode impedir as demais). Exportada pra ser testável direto.
 */
export async function evaluateOverdueTask(
  task: OverdueTask,
  today: Date,
  /** Preferência do responsável, já resolvida em lote pela varredura. */
  opts: { enabled?: boolean } = {},
): Promise<OverdueOutcome> {
  if (!task.assigneeId || !task.dueDate) return "SKIPPED_NO_ASSIGNEE";

  // Desligada pelo responsável: o produtor NÃO cria (nem para esconder depois).
  const enabled =
    opts.enabled ??
    (await isNotificationEnabled(
      TENANT_ID,
      task.assigneeId,
      TASK_OVERDUE_EVENT,
    ));
  if (!enabled) return "SKIPPED_DISABLED";

  const late = daysLate(task.dueDate, today);
  try {
    const { created } = await createNotificationIfAbsent(prisma, {
      space: task.space as SpaceId,
      userId: task.assigneeId,
      type: TASK_OVERDUE_EVENT,
      title: "Tarefa atrasada",
      message:
        late === 1
          ? `"${task.title}" venceu ontem e ainda está aberta.`
          : `"${task.title}" está atrasada há ${late} dias e ainda está aberta.`,
      entityType: "Task",
      entityId: task.id,
      metadata: { dueDate: task.dueDate.toISOString(), daysLate: late },
      dedupKey: buildOverdueDedupKey(task.id, today),
    });
    // Chave do dia já registrada (esta varredura ou uma concorrente): a
    // idempotência funcionando, sem erro no banco (Bug-027).
    if (!created) return "ALREADY_NOTIFIED";
  } catch (err) {
    // Rede de segurança: P2002 no dedupKey continua significando "já
    // notificada hoje", se algum caminho ainda chegar ao `create`.
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      return "ALREADY_NOTIFIED";
    }
    throw err;
  }
  return "NOTIFIED";
}

/**
 * Varre `TARGET_SPACES` por tarefas vencidas e ainda ativas. Isolamento em
 * duas camadas (mesmo padrão de activity-monitor.ts): falha ao processar o
 * LOTE de um Space é ERROR-recuperável e não impede os demais Spaces; falha
 * isolada de 1 tarefa (Promise.allSettled) não impede as demais tarefas do
 * mesmo Space. Encerra com um `logInfo` de resumo (checked/notified/erros)
 * para diagnóstico — o cron devolve o mesmo objeto na resposta HTTP.
 */
export async function runOverdueTaskReminderSweep(
  now: Date = new Date(),
): Promise<OverdueReminderResult> {
  const today = operationalStartOfDay(now);
  const result: OverdueReminderResult = {
    checked: 0,
    notified: 0,
    alreadyNotifiedToday: 0,
    skippedNoAssignee: 0,
    skippedDisabled: 0,
    errors: [],
  };

  for (const space of TARGET_SPACES) {
    try {
      const { inactiveStatuses } = getSpace(space).board;
      const tasks = await prisma.task.findMany({
        where: {
          tenantId: TENANT_ID,
          space,
          deletedAt: null,
          status: { notIn: inactiveStatuses },
          dueDate: { lt: today },
          // Usuário de IA não recebe notificação: tarefa atribuída a um
          // agente fica fora da varredura. Sem responsável continua entrando
          // (é contada em `skippedNoAssignee`).
          OR: [{ assigneeId: null }, { assignee: { is: { kind: "HUMAN" } } }],
        },
        select: {
          id: true,
          title: true,
          space: true,
          assigneeId: true,
          dueDate: true,
        },
      });

      // Preferências dos responsáveis em UMA consulta (sem N+1 por tarefa).
      const assigneeIds = tasks
        .map((t) => t.assigneeId)
        .filter((id): id is string => id !== null);
      const prefs = await loadNotificationPreferences(TENANT_ID, assigneeIds, [
        TASK_OVERDUE_EVENT,
      ]);

      const settled = await Promise.allSettled(
        tasks.map((t) =>
          evaluateOverdueTask(t, today, {
            enabled: t.assigneeId
              ? (prefs.get(t.assigneeId)?.get(TASK_OVERDUE_EVENT) ?? true)
              : undefined,
          }),
        ),
      );

      for (let i = 0; i < settled.length; i++) {
        const outcome = settled[i];
        result.checked++;
        if (outcome.status === "fulfilled") {
          if (outcome.value === "NOTIFIED") result.notified++;
          else if (outcome.value === "ALREADY_NOTIFIED")
            result.alreadyNotifiedToday++;
          else if (outcome.value === "SKIPPED_DISABLED")
            result.skippedDisabled++;
          else result.skippedNoAssignee++;
        } else {
          const taskId = tasks[i].id;
          result.errors.push(`tarefa ${taskId} (${space}): ${outcome.reason}`);
          // WARN: falha isolada e recuperável — as demais tarefas/Spaces
          // continuam sendo processados.
          await logWarn({
            scope: "tarefas",
            action: "overdue-reminder",
            message:
              "Falha ao notificar tarefa atrasada — as demais continuam.",
            space,
            userId: tasks[i].assigneeId ?? undefined,
            metadata: { taskId },
            error: outcome.reason,
          });
        }
      }
    } catch (err) {
      // ERROR: o LOTE inteiro do espaço falhou (listagem indisponível) —
      // nenhuma tarefa deste Space foi avaliada, mas os outros seguem.
      result.errors.push(
        `espaço ${space}: ${err instanceof Error ? err.message : String(err)}`,
      );
      await logError({
        scope: "tarefas",
        action: "overdue-reminder",
        message: `Falha ao processar o lembrete de tarefas atrasadas do espaço ${space}.`,
        space,
        error: err,
      });
    }
  }

  await logInfo({
    scope: "tarefas",
    action: "overdue-reminder",
    message: "Varredura de tarefas atrasadas concluída.",
    metadata: { ...result, errors: undefined },
  });

  return result;
}
