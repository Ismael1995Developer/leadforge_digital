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
import { SPACE_IDS, getSpace, type SpaceId } from "@backend/lib/spaces/config";
import { getSchedule } from "@backend/lib/usuarios/repository";
import {
  evaluateScheduleWindow,
  toScheduleSnapshot,
} from "@backend/lib/usuarios/classify-hours";
import { logWarn, logError } from "@backend/lib/observability/logger";
import { createNotificationIfAbsent } from "@backend/lib/notificacoes/repository";
import {
  isNotificationEnabled,
  loadNotificationPreferences,
} from "@backend/lib/notificacoes/preferences";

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

/**
 * Janela de silêncio do aviso de ausência: depois de avisar um usuário, nenhum
 * outro aviso para ele nas 4 horas seguintes — mesmo que o alerta seja limpo
 * (pausa, cronômetro, fim do expediente) e a ausência recomece, ou que outro
 * espaço entre em condição. Medida em tempo absoluto (milissegundos), então
 * independe de fuso do servidor e de horário de verão.
 */
export const ACTIVITY_MISSING_SILENCE_MS = 4 * 60 * 60 * 1000;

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
 * Chave de idempotência do aviso: POR USUÁRIO e por balde de 4 h — nunca por
 * espaço. Era `tipo:user:space:idleSince`: um admin com acesso a quatro espaços
 * gerava quatro avisos iguais, e cada episódio novo gerava outro. Quem faz a
 * chave valer é o índice único `tenantId+dedupKey` do banco. Dois avisos do
 * mesmo usuário com ≥ 4 h de distância sempre caem em baldes diferentes, então
 * a chave nunca bloqueia um aviso que a janela de silêncio já liberou.
 */
export function buildActivityMissingWindowKey(
  userId: string,
  now: Date,
): string {
  const bucket = Math.floor(now.getTime() / ACTIVITY_MISSING_SILENCE_MS);
  return `${TASK_ACTIVITY_MISSING_EVENT}:${userId}:${bucket}`;
}

/** Um espaço em ausência que ainda não foi avisado. */
export interface DueIdleSpace {
  space: SpaceId;
  idleSince: Date;
  minutesIdle: number;
}

function spaceNamesPt(spaces: SpaceId[]): string {
  const names = spaces.map((s) => getSpace(s).name);
  return names.length <= 1
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} e ${names[names.length - 1]}`;
}

/** Texto do aviso (sem dado pessoal): agrega os espaços quando são vários. */
export function buildActivityMissingMessage(due: DueIdleSpace[]): string {
  const minutes = Math.max(...due.map((d) => d.minutesIdle));
  const base = `Você está em sua jornada e está há ${minutes} minutos sem uma tarefa em andamento`;
  return due.length <= 1
    ? `${base}.`
    : `${base} nos espaços: ${spaceNamesPt(due.map((d) => d.space))}.`;
}

export type ActivityEmitOutcome =
  | "CREATED"
  | "SILENCED"
  | "DISABLED"
  | "FAILED";

/**
 * Cria NO MÁXIMO um aviso de ausência para o usuário, somando todos os
 * espaços em `due`. Ordem das barreiras:
 *  1. preferência — desligada, NADA é criado (nem para esconder depois);
 *  2. lock por usuário (advisory, dentro da transação): dois workers não
 *     passam juntos pelo passo 3;
 *  3. silêncio de 4 h: já houve aviso deste tipo para o usuário → não cria e
 *     NÃO marca `remindedAt` (a condição segue pendente e, passada a janela,
 *     avisa uma vez);
 *  4. criação + `remindedAt` de TODOS os espaços na MESMA transação — nunca
 *     "lembrado" sem notificação persistida. A unique da `dedupKey` é a rede
 *     de segurança do banco.
 * `enabled` vem em lote da varredura (sem N+1); ausente, é consultado.
 */
export async function emitActivityMissing(
  userId: string,
  due: DueIdleSpace[],
  now: Date,
  opts: { enabled?: boolean } = {},
): Promise<ActivityEmitOutcome> {
  if (due.length === 0) return "SILENCED";
  const enabled =
    opts.enabled ??
    (await isNotificationEnabled(
      TENANT_ID,
      userId,
      TASK_ACTIVITY_MISSING_EVENT,
    ));
  if (!enabled) return "DISABLED";

  const ordered = [...due].sort(
    (a, b) => SPACE_IDS.indexOf(a.space) - SPACE_IDS.indexOf(b.space),
  );
  const primary = ordered[0];
  const since = new Date(now.getTime() - ACTIVITY_MISSING_SILENCE_MS);

  try {
    return await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${TASK_ACTIVITY_MISSING_EVENT}:${TENANT_ID}:${userId}`})::bigint)`;

        const recent = await tx.notification.findFirst({
          where: {
            tenantId: TENANT_ID,
            userId,
            type: TASK_ACTIVITY_MISSING_EVENT,
            createdAt: { gt: since },
          },
          select: { id: true },
        });
        if (recent) return "SILENCED" as const;

        const { created } = await createNotificationIfAbsent(tx, {
          tenantId: TENANT_ID,
          space: primary.space,
          userId,
          type: TASK_ACTIVITY_MISSING_EVENT,
          title: "Sem atividade registrada",
          message: buildActivityMissingMessage(ordered),
          // `idleSince` é o do espaço principal (o de `Notification.space`); a
          // escalada por e-mail confere se aquele episódio ainda é o mesmo.
          metadata: {
            minutesIdle: Math.max(...ordered.map((d) => d.minutesIdle)),
            idleSince: primary.idleSince.toISOString(),
            spaces: ordered.map((d) => d.space),
          },
          dedupKey: buildActivityMissingWindowKey(userId, now),
          createdAt: now,
        });
        // Outro worker já registrou o aviso desta janela: o banco fez a
        // idempotência (ON CONFLICT DO NOTHING, sem abortar a transação —
        // Bug-027). Mesmo efeito do P2002 de antes: nada é gravado e
        // `remindedAt` não é marcado.
        if (!created) return "SILENCED" as const;
        for (const d of ordered) {
          await tx.userActivityAlert.upsert({
            where: {
              tenantId_userId_space: {
                tenantId: TENANT_ID,
                userId,
                space: d.space,
              },
            },
            create: {
              tenantId: TENANT_ID,
              userId,
              space: d.space,
              idleSince: d.idleSince,
              remindedAt: now,
            },
            update: { remindedAt: now },
          });
        }
        return "CREATED" as const;
      },
      { timeout: 15_000 },
    );
  } catch (err) {
    // Rede de segurança: P2002 na dedupKey = outro worker criou o aviso desta
    // janela (mesmo significado de `created: false`). Não é falha.
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      return "SILENCED";
    }
    // Qualquer outra falha impede a entrega de verdade: ERROR, e `remindedAt`
    // continua sem marcar — a próxima varredura tenta de novo.
    await logError({
      scope: "tarefas",
      action: "notification-dispatch",
      message:
        "Falha ao persistir notificação de ausência — remindedAt não marcado, próxima varredura tenta de novo.",
      space: primary.space,
      userId,
      error: err,
    });
    return "FAILED";
  }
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

export type SpaceIdleState =
  | { status: "ACTIVE" }
  | { status: "REMINDED" }
  | ({ status: "DUE" } & DueIdleSpace);

/**
 * Detecta, para UM usuário em UM espaço, se há ausência a avisar. Só mexe no
 * estado do espaço (`UserActivityAlert`: 1ª detecção, limpeza ao voltar a
 * trabalhar) — NÃO cria notificação: quem avisa é `emitActivityMissing`, uma
 * vez por usuário somando os espaços. Nunca lança por regra de negócio.
 */
export async function detectSpaceIdle(
  userId: string,
  space: SpaceId,
  toleranceMinutes: number,
  now: Date,
): Promise<SpaceIdleState> {
  const schedule = await getSchedule(userId, space);
  const window = evaluateScheduleWindow(now, toScheduleSnapshot(schedule));
  if (!window.withinWindow) {
    // Fora da jornada, break ou dia não útil — nunca é ausência (Regra 3).
    await clearActivityAlert(userId, space);
    return { status: "ACTIVE" };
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
    return { status: "ACTIVE" };
  }

  const existing = await prisma.userActivityAlert.findUnique({
    where: { tenantId_userId_space: { tenantId: TENANT_ID, userId, space } },
  });

  // Já avisado neste episódio — anti-spam: confirma o estado (Regra 4).
  if (existing?.remindedAt) return { status: "REMINDED" };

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
    return { status: "ACTIVE" };
  }

  return { status: "DUE", space, idleSince, minutesIdle };
}

/**
 * Avalia UM colaborador em UM Space e, havendo ausência a avisar, avisa (com
 * as mesmas barreiras de `emitActivityMissing`). Mantida para testes e uso
 * pontual; a varredura usa `detectSpaceIdle` por espaço e AVISA UMA VEZ por
 * usuário. `IDLE` = há ausência pendente (avisada agora ou retida por
 * preferência/silêncio).
 */
export async function evaluateUserActivity(
  userId: string,
  space: SpaceId,
  toleranceMinutes: number,
  now: Date,
): Promise<ActivityStatus> {
  const state = await detectSpaceIdle(userId, space, toleranceMinutes, now);
  if (state.status === "ACTIVE") return "ACTIVE";
  if (state.status === "REMINDED") return "REMINDED";
  await emitActivityMissing(userId, [state], now);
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
 * falha ao processar o LOTE inteiro de um Space é recuperável e não impede os
 * outros; falha isolada de 1 usuário (Promise.allSettled) não impede os
 * demais. A DETECÇÃO é por usuário × espaço; o AVISO é um por usuário, com as
 * preferências carregadas em lote (uma consulta para toda a varredura).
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
  const dueByUser = new Map<string, DueIdleSpace[]>();

  for (const space of SPACE_IDS) {
    try {
      const { toleranceMinutes } = await getActivityMonitorSettings(space);
      const users = await usersWithSpaceAccess(space);

      const settled = await Promise.allSettled(
        users.map((u) => detectSpaceIdle(u.id, space, toleranceMinutes, now)),
      );

      for (let i = 0; i < settled.length; i++) {
        const outcome = settled[i];
        result.checked++;
        if (outcome.status === "fulfilled") {
          const state = outcome.value;
          if (state.status === "ACTIVE") result.active++;
          else if (state.status === "REMINDED") result.reminded++;
          else {
            result.idle++;
            const list = dueByUser.get(users[i].id) ?? [];
            list.push({
              space: state.space,
              idleSince: state.idleSince,
              minutesIdle: state.minutesIdle,
            });
            dueByUser.set(users[i].id, list);
          }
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
      // ERROR: o LOTE inteiro do espaço falhou — nenhum usuário deste Space
      // foi avaliado, mas os outros Spaces seguem normalmente.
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

  if (dueByUser.size === 0) return result;

  // Preferências de TODOS os usuários com ausência pendente, em uma consulta.
  const prefs = await loadNotificationPreferences(
    TENANT_ID,
    [...dueByUser.keys()],
    [TASK_ACTIVITY_MISSING_EVENT],
  );
  for (const [userId, due] of dueByUser) {
    const enabled =
      prefs.get(userId)?.get(TASK_ACTIVITY_MISSING_EVENT) ?? false;
    try {
      await emitActivityMissing(userId, due, now, { enabled });
    } catch (err) {
      result.errors.push(`usuário ${userId}: ${err}`);
    }
  }
  return result;
}
