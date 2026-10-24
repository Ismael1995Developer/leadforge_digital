/**
 * Monitor de "usuário em jornada sem atividade" (Fase 10) — detecta
 * colaboradores que deveriam estar trabalhando (dentro da jornada
 * configurada, fora de break, dia útil) mas não têm nenhuma sessão HUMAN de
 * cronômetro ativa há mais tempo que a tolerância do Space.
 *
 * Fonte de verdade 100% backend — nunca depende de browser aberto:
 * - WorkSchedule (via getSchedule, já com fallback pra jornada padrão do
 *   Space) + evaluateScheduleWindow (lib/usuarios/classify-hours.ts) pra
 *   decidir "está dentro da janela efetiva agora", timezone-correto (o cron
 *   roda no fuso do host, quase nunca o mesmo da jornada configurada).
 * - TaskActiveSession (executor HUMAN) pra saber se há timer rodando —
 *   AI/SYSTEM/MONITORING nunca contam como atividade humana.
 * - User.active + acesso ao Space (mesmo critério de listTeam()/
 *   userHasSpaceAccess em lib/tarefas/repository.ts) pra saber quem é
 *   "colaborador do Space".
 *
 * Estado anti-spam (UserActivityAlert) — só existe uma linha enquanto o
 * colaborador está OCIOSO/LEMBRADO; ACTIVE é a AUSÊNCIA da linha:
 *   IDLE → REMINDED → (volta a trabalhar) → ACTIVE (linha apagada)
 *
 * Fase 11 — Central de Notificações: a transição pra REMINDED cria uma
 * `Notification` (lib/notificacoes) na MESMA transação que marca
 * `remindedAt` (ver emitActivityMissingEvent/evaluateUserActivity) — nunca
 * marca "lembrado" sem a notificação ter sido persistida de fato.
 */

import { prisma } from "@backend/lib/prisma";
import { Prisma } from "@prisma/client";
import { SPACE_IDS, type SpaceId } from "@backend/lib/spaces/config";
import { getSchedule } from "@backend/lib/usuarios/repository";
import {
  evaluateScheduleWindow,
  toScheduleSnapshot,
} from "@backend/lib/usuarios/classify-hours";
import { logWarn, logError } from "@backend/lib/observability/logger";
import { createNotification } from "@backend/lib/notificacoes/repository";

const TENANT_ID = "leadforge";

/** Tolerância padrão (minutos) quando o Space ainda não configurou a própria. */
export const DEFAULT_TOLERANCE_MINUTES = 15;

// ---------------------------------------------------------------------------
// Configuração por Space (reaproveita o padrão de WaInboxSettings: 1 linha
// por tenant+espaço, upsert — ver ActivityMonitorSettings no schema).
// ---------------------------------------------------------------------------

/** Minutos de escalada por e-mail (Fase 13) quando o Space não configurou o próprio. */
export const DEFAULT_EMAIL_AFTER_MINUTES = 30;

export interface ActivityMonitorConfig {
  toleranceMinutes: number;
  emailAfterMinutes: number;
}

export async function getActivityMonitorSettings(
  space: SpaceId,
): Promise<ActivityMonitorConfig> {
  const row = await prisma.activityMonitorSettings.findUnique({
    where: { tenantId_space: { tenantId: TENANT_ID, space } },
  });
  return {
    toleranceMinutes: row?.toleranceMinutes ?? DEFAULT_TOLERANCE_MINUTES,
    emailAfterMinutes: row?.emailAfterMinutes ?? DEFAULT_EMAIL_AFTER_MINUTES,
  };
}

export async function upsertActivityMonitorSettings(
  space: SpaceId,
  toleranceMinutes: number,
  emailAfterMinutes?: number,
): Promise<ActivityMonitorConfig> {
  const row = await prisma.activityMonitorSettings.upsert({
    where: { tenantId_space: { tenantId: TENANT_ID, space } },
    create: {
      tenantId: TENANT_ID,
      space,
      toleranceMinutes,
      ...(emailAfterMinutes !== undefined && { emailAfterMinutes }),
    },
    update: {
      toleranceMinutes,
      ...(emailAfterMinutes !== undefined && { emailAfterMinutes }),
    },
  });
  return {
    toleranceMinutes: row.toleranceMinutes,
    emailAfterMinutes: row.emailAfterMinutes,
  };
}

// ---------------------------------------------------------------------------
// Evento reutilizável — a partir da Fase 11 (Central de Notificações), a
// abstração cria a notificação INTERNA persistente (`Notification`, ver
// lib/notificacoes). Os canais externos (e-mail e Telegram) entregam essa
// Notification depois, cada um no seu cron (`lib/notificacoes/
// emailDispatch.ts` e `telegramDispatch.ts`) — nada aqui espera por eles, e
// adicionar outro canal não muda `runActivityMonitorSweep` nem
// `evaluateUserActivity`.
// ---------------------------------------------------------------------------

export const TASK_ACTIVITY_MISSING_EVENT = "task.activity_missing" as const;

/** Contexto MÍNIMO do evento — só IDs/números, sem nome/e-mail/telefone. */
export interface TaskActivityMissingEvent {
  type: typeof TASK_ACTIVITY_MISSING_EVENT;
  userId: string;
  space: SpaceId;
  /** ISO 8601 — quando a ausência começou a ser detectada. */
  idleSince: string;
  minutesIdle: number;
}

export function buildActivityMissingEvent(
  userId: string,
  space: SpaceId,
  idleSince: Date,
  now: Date,
): TaskActivityMissingEvent {
  return {
    type: TASK_ACTIVITY_MISSING_EVENT,
    userId,
    space,
    idleSince: idleSince.toISOString(),
    minutesIdle: Math.max(
      0,
      Math.floor((now.getTime() - idleSince.getTime()) / 60_000),
    ),
  };
}

/**
 * Chave de idempotência determinística da ocorrência — a MESMA ausência
 * (mesmo usuário+Space+instante de início) nunca gera duas notificações,
 * garantido pelo índice único `tenantId+dedupKey` no banco (ver schema),
 * não só por esta função. `idleSince` (não `now`) é o que torna a chave
 * estável entre a 1ª tentativa e um retry — `now` muda a cada varredura,
 * `idleSince` não (é gravado uma vez e nunca sobrescrito enquanto a linha
 * de `UserActivityAlert` existir).
 */
export function buildActivityMissingDedupKey(
  event: TaskActivityMissingEvent,
): string {
  return `${event.type}:${event.userId}:${event.space}:${event.idleSince}`;
}

/**
 * Ponto único de despacho do evento — hoje cria a notificação interna
 * persistente (canais externos de verdade ficam pra próxima fase). Recebe
 * `tx` (cliente de transação) porque o caller (`evaluateUserActivity`)
 * precisa que "notificação criada" e "UserActivityAlert.remindedAt marcado"
 * sejam tudo-ou-nada: PODE lançar (P2002 de dedupKey duplicado, erro de
 * banco etc.) de propósito — se lançar, a transação inteira desfaz e
 * `remindedAt` NÃO fica marcado, pra próxima varredura tentar de novo (nunca
 * perder o alerta por causa de uma falha ao persistir).
 */
export async function emitActivityMissingEvent(
  tx: Prisma.TransactionClient,
  event: TaskActivityMissingEvent,
): Promise<void> {
  await createNotification(tx, {
    space: event.space,
    userId: event.userId,
    type: event.type,
    title: "Sem atividade registrada",
    message: `Você está em sua jornada e está há ${event.minutesIdle} minutos sem uma tarefa em andamento.`,
    // `idleSince` fica em metadata (além do dedupKey) pra Fase 13 (escalada
    // por e-mail) poder checar, no momento do envio, se o `UserActivityAlert`
    // ainda é ESTE mesmo episódio de ausência (ver lib/notificacoes/emailDelivery.ts)
    // sem precisar reinterpretar a string do dedupKey.
    metadata: { minutesIdle: event.minutesIdle, idleSince: event.idleSince },
    dedupKey: buildActivityMissingDedupKey(event),
  });
}

// ---------------------------------------------------------------------------
// Varredura
// ---------------------------------------------------------------------------

export type ActivityStatus = "ACTIVE" | "IDLE" | "REMINDED";

export interface ActivitySweepResult {
  checked: number;
  active: number;
  idle: number;
  reminded: number;
  errors: string[];
}

/** Apaga o alerta pendente (se houver) — usuário voltou a ficar ACTIVE. */
async function clearActivityAlert(
  userId: string,
  space: SpaceId,
): Promise<void> {
  await prisma.userActivityAlert.deleteMany({
    where: { tenantId: TENANT_ID, userId, space },
  });
}

/**
 * Avalia UM colaborador em UM Space. Nunca lança por regra de negócio — só
 * por falha técnica real (erro de banco), que o caller isola via
 * Promise.allSettled (Regra 5: falha de 1 usuário não pode interromper os
 * demais). Exportada (não só usada internamente por runActivityMonitorSweep)
 * pra ser testável direto, sem precisar varrer todo o dataset compartilhado
 * do Postgres de dev — a mesma função que o cron usa por usuário.
 */
export async function evaluateUserActivity(
  userId: string,
  space: SpaceId,
  toleranceMinutes: number,
  now: Date,
): Promise<ActivityStatus> {
  const schedule = await getSchedule(userId, space);
  const window = evaluateScheduleWindow(now, toScheduleSnapshot(schedule));
  if (!window.withinWindow) {
    // Fora da jornada, break ou dia não útil — nunca é ausência (Regra 3).
    await clearActivityAlert(userId, space);
    return "ACTIVE";
  }

  // Sessão HUMAN ativa em QUALQUER Space (exclusividade HUMAN já é global
  // por usuário, não por Space — mesma regra de assertNoHumanOverlap em
  // lib/tarefas/repository.ts): estar trabalhando em outro espaço agora não
  // pode virar "ausência" neste. AI/SYSTEM/MONITORING nunca contam (Regra 3).
  const activeHuman = await prisma.taskActiveSession.findFirst({
    where: { userId, executor: "HUMAN" },
    select: { id: true },
  });
  if (activeHuman) {
    await clearActivityAlert(userId, space);
    return "ACTIVE";
  }

  const existing = await prisma.userActivityAlert.findUnique({
    where: { tenantId_userId_space: { tenantId: TENANT_ID, userId, space } },
  });

  // Já lembrado numa varredura anterior — anti-spam: confirma o estado, não
  // dispara evento de novo (Regra 4).
  if (existing?.remindedAt) return "REMINDED";

  const idleSince = existing?.idleSince ?? now;
  const minutesIdle = Math.floor(
    (now.getTime() - idleSince.getTime()) / 60_000,
  );

  if (minutesIdle < toleranceMinutes) {
    // Dentro da jornada, sem timer, mas ainda dentro da tolerância — registra
    // a 1ª detecção (se ainda não havia) pra próxima varredura saber há
    // quanto tempo isso é verdade, mas não conta como ausência ainda.
    if (!existing) {
      await prisma.userActivityAlert.create({
        data: { tenantId: TENANT_ID, userId, space, idleSince: now },
      });
    }
    return "ACTIVE";
  }

  // Tolerância excedida agora (1ª vez): cria a notificação e marca REMINDED
  // na MESMA transação — se a notificação falhar, tudo desfaz (remindedAt
  // não fica marcado) e a próxima varredura tenta de novo.
  const event = buildActivityMissingEvent(userId, space, idleSince, now);
  try {
    await prisma.$transaction(async (tx) => {
      await emitActivityMissingEvent(tx, event);
      await tx.userActivityAlert.upsert({
        where: {
          tenantId_userId_space: { tenantId: TENANT_ID, userId, space },
        },
        create: {
          tenantId: TENANT_ID,
          userId,
          space,
          idleSince: now,
          remindedAt: now,
        },
        update: { remindedAt: now },
      });
    });
  } catch (err) {
    // P2002 no dedupKey = outra varredura concorrente já criou a MESMA
    // notificação (mesmo userId+space+idleSince) e já deve ter marcado
    // remindedAt — não é falha de entrega, é a idempotência funcionando.
    // Nada a registrar; o estado já está correto.
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      return "REMINDED";
    }

    // Qualquer outra falha É impedimento real de entrega (Regra 9): ERROR,
    // e `remindedAt` continua sem marcar — a próxima varredura tenta de novo.
    await logError({
      scope: "tarefas",
      action: "notification-dispatch",
      message:
        "Falha ao persistir notificação de ausência — remindedAt não marcado, próxima varredura tenta de novo.",
      space,
      userId,
      error: err,
    });
    return "IDLE";
  }
  return "IDLE";
}

/** Colaboradores ativos com acesso ao Space — mesmo critério de listTeam()/
 *  userHasSpaceAccess (lib/tarefas/repository.ts), sem depender de cookie
 *  (cron não tem sessão). Admin acessa todo Space por design. Exportada
 *  (Fase 9.2) pra ser reaproveitada pelo monitor de meta semanal
 *  (lib/jornada/weeklyTargetMonitor.ts) — mesmo critério de "quem é
 *  colaborador do Space", sem duplicar a query. */
export async function usersWithSpaceAccess(
  space: SpaceId,
): Promise<{ id: string }[]> {
  return prisma.user.findMany({
    where: {
      active: true,
      // IA não tem jornada: alerta de ociosidade/meta semanal não se aplica.
      kind: "HUMAN",
      OR: [{ role: "admin" }, { spaces: { has: space } }],
    },
    select: { id: true },
  });
}

/**
 * Varre todos os Spaces/colaboradores. Isolamento em duas camadas (Regra 5):
 * falha ao processar o LOTE inteiro de um Space (ex.: settings/listagem de
 * usuários indisponível) é WARN-recuperável e não impede os outros Spaces;
 * falha isolada de 1 usuário dentro de um Space (Promise.allSettled) não
 * impede os demais usuários do mesmo Space.
 */
export async function runActivityMonitorSweep(
  now: Date = new Date(),
): Promise<ActivitySweepResult> {
  const result: ActivitySweepResult = {
    checked: 0,
    active: 0,
    idle: 0,
    reminded: 0,
    errors: [],
  };

  for (const space of SPACE_IDS) {
    try {
      const { toleranceMinutes } = await getActivityMonitorSettings(space);
      const users = await usersWithSpaceAccess(space);

      const settled = await Promise.allSettled(
        users.map((u) =>
          evaluateUserActivity(u.id, space, toleranceMinutes, now),
        ),
      );

      for (let i = 0; i < settled.length; i++) {
        const outcome = settled[i];
        result.checked++;
        if (outcome.status === "fulfilled") {
          if (outcome.value === "ACTIVE") result.active++;
          else if (outcome.value === "IDLE") result.idle++;
          else result.reminded++;
        } else {
          const userId = users[i].id;
          result.errors.push(`usuário ${userId} (${space}): ${outcome.reason}`);
          // WARN: falha isolada e recuperável — os demais usuários/Spaces
          // continuam sendo processados (Regra 7 — observabilidade).
          await logWarn({
            scope: "tarefas",
            action: "activity-monitor",
            message:
              "Falha ao avaliar atividade de um colaborador — os demais continuam.",
            space,
            userId,
            error: outcome.reason,
          });
        }
      }
    } catch (err) {
      // ERROR: o LOTE inteiro do espaço falhou (settings ou listagem de
      // usuários indisponíveis) — nenhum usuário deste Space foi avaliado,
      // mas os outros Spaces seguem normalmente.
      result.errors.push(
        `espaço ${space}: ${err instanceof Error ? err.message : String(err)}`,
      );
      await logError({
        scope: "tarefas",
        action: "activity-monitor",
        message: `Falha ao processar o monitor de atividade do espaço ${space}.`,
        space,
        error: err,
      });
    }
  }

  return result;
}
