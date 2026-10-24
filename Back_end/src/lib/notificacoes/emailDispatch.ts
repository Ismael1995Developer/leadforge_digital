/**
 * Escalada por e-mail da Central de Notificações (Fase 13) — canal EMAIL.
 *
 * A `Notification` (lib/notificacoes/repository.ts) continua sendo a única
 * fonte de verdade; e-mail é só mais um jeito de ENTREGAR o que já foi
 * persistido internamente. Fluxo:
 *
 *   Activity Monitor → Notification persistida → escalada de tempo → e-mail
 *
 * Roda num cron SEPARADO (`/api/cron/notificacoes-email`), nunca dentro da
 * transação que cria a Notification (essa precisa continuar rápida — Regra 6
 * do briefing). Cada notificação elegível passa por:
 *
 *   1. revalidar se a ausência AINDA é válida (o usuário pode ter retomado
 *      entre a criação da Notification e agora — Regra 8, nunca envia
 *      e-mail "velho");
 *   2. `claimDelivery` (idempotente no banco — ver repository.ts);
 *   3. resolver o destinatário SÓ pelo `User` persistido (nunca por metadata
 *      do evento — Regra 4/10) e conferir a permissão dele: só recebe quem o
 *      admin habilitou para este e-mail, e usuário de IA nunca
 *      (`email-permissions.ts`);
 *   4. `sendEmail`;
 *   5. marcar SENT/FAILED — falha do SMTP nunca toca a Notification nem o
 *      UserActivityAlert (Regra 6/11).
 */

import { prisma } from "@backend/lib/prisma";
import type { Notification } from "@prisma/client";
import { SPACE_IDS, type SpaceId } from "@backend/lib/spaces/config";
import { logWarn, logError } from "@backend/lib/observability/logger";
import { sendEmail } from "@backend/lib/email/sender";
import {
  getActivityMonitorSettings,
  TASK_ACTIVITY_MISSING_EVENT,
} from "@backend/lib/tarefas/activity-monitor";
import {
  findEligibleNotificationsForChannel,
  claimDelivery,
  markDeliverySent,
  markDeliveryFailed,
  markDeliveryUndeliverable,
} from "./repository";
import { activityMissingEmail } from "./emails";
import {
  emailNotificationBlockReason,
  type UserEmailNotificationKey,
} from "./email-permissions";

const TENANT_ID = "leadforge";

/** Permissão por usuário que libera este e-mail (ver email-permissions.ts). */
const ACTIVITY_EMAIL_PERMISSION: UserEmailNotificationKey =
  "activity.missing_task";

/** Limite conservador de tentativas (Regra 7) — não tenta indefinidamente. */
export const MAX_EMAIL_ATTEMPTS = 3;

export interface EmailEscalationResult {
  checked: number;
  sent: number;
  failed: number;
  /** Ausência já recuperada, entrega já esgotada, ou usuário não elegível
   *  (sem e-mail/inativo) — nenhum desses é erro, só "não havia o que enviar". */
  skipped: number;
  errors: string[];
}

export function meuDiaUrl(): string {
  const base = (
    process.env.NEXT_PUBLIC_BASE_URL?.replace(/\/$/, "") ||
    "https://leadforgedigital.com.br"
  ).trim();
  return `${base}/dashboard/meu-dia`;
}

export interface ActivityMissingMetadata {
  minutesIdle?: number;
  idleSince?: string;
}

export function readMetadata(
  notification: Notification,
): ActivityMissingMetadata {
  const raw = notification.metadata;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return raw as ActivityMissingMetadata;
}

/**
 * A ausência que gerou a Notification ainda está em curso? Verificado pelo
 * `UserActivityAlert` (mesma fonte de verdade do Activity Monitor), NUNCA
 * pela Notification em si (que é só um retrato do momento em que foi criada
 * — Regra 8). Sem alerta = usuário já recuperou (linha apagada por
 * `clearActivityAlert`). Alerta com `idleSince` DIFERENTE = já é outro
 * episódio de ausência; o desta Notification acabou.
 */
export async function isActivityStillIdle(
  userId: string,
  space: SpaceId,
  idleSinceIso: string,
): Promise<boolean> {
  const alert = await prisma.userActivityAlert.findUnique({
    where: { tenantId_userId_space: { tenantId: TENANT_ID, userId, space } },
  });
  if (!alert) return false;
  return alert.idleSince.toISOString() === idleSinceIso;
}

type ProcessOutcome = "sent" | "failed" | "skipped";

async function processNotification(
  notification: Notification,
  space: SpaceId,
): Promise<ProcessOutcome> {
  const metadata = readMetadata(notification);
  if (!metadata.idleSince) {
    // Notification sem o metadata necessário pra revalidar (ex.: de um tipo
    // futuro que ainda não popula idleSince) — não dá pra confirmar que a
    // ausência continua válida, então não escala por segurança.
    return "skipped";
  }

  const stillIdle = await isActivityStillIdle(
    notification.userId,
    space,
    metadata.idleSince,
  );
  if (!stillIdle) return "skipped"; // Regra 8 — usuário já retomou.

  const delivery = await claimDelivery(notification.id, "EMAIL");
  if (delivery.status === "SENT") return "skipped"; // já entregue.
  if (delivery.status === "FAILED" && delivery.attempts >= MAX_EMAIL_ATTEMPTS) {
    return "skipped"; // esgotou as tentativas.
  }

  const user = await prisma.user.findUnique({
    where: { id: notification.userId },
    select: {
      email: true,
      active: true,
      name: true,
      kind: true,
      emailNotifications: true,
    },
  });
  // Além de existir e estar ativo, o usuário precisa da PERMISSÃO deste
  // e-mail (admin habilita em Usuários) — e usuário de IA nunca recebe. Não
  // entregável é terminal de propósito: habilitar a permissão depois não
  // dispara o lembrete de uma ausência antiga (Regra 8).
  const blocked = !user
    ? "Usuário não encontrado"
    : (emailNotificationBlockReason(user, ACTIVITY_EMAIL_PERMISSION) ??
      (user.email ? null : "Usuário sem e-mail cadastrado"));
  if (!user || blocked) {
    await markDeliveryUndeliverable(
      delivery.id,
      blocked ?? "Usuário não encontrado",
      MAX_EMAIL_ATTEMPTS,
    );
    return "skipped"; // Regra 4 — não é falha sistêmica.
  }

  const minutesIdle =
    typeof metadata.minutesIdle === "number" ? metadata.minutesIdle : 0;
  const { subject, html } = activityMissingEmail({
    name: user.name,
    minutesIdle,
    meuDiaUrl: meuDiaUrl(),
  });

  const result = await sendEmail({
    to: user.email,
    subject,
    html,
    senderProfile: "UPDATES",
  });
  if (result.success) {
    await markDeliverySent(delivery.id);
    return "sent";
  }

  const attemptsAfter = delivery.attempts + 1;
  await markDeliveryFailed(
    delivery.id,
    result.error || "Falha desconhecida ao enviar e-mail",
  );

  // WARN pra falha isolada e ainda recuperável; ERROR quando esta foi a
  // última tentativa permitida (Regra 9). Nunca o endereço/conteúdo do
  // e-mail no log — só o userId (identificador interno, não PII de contato).
  const logFn = attemptsAfter >= MAX_EMAIL_ATTEMPTS ? logError : logWarn;
  await logFn({
    scope: "tarefas",
    action: "notification-email",
    message:
      attemptsAfter >= MAX_EMAIL_ATTEMPTS
        ? "Falha ao enviar e-mail de ausência — tentativas esgotadas."
        : "Falha ao enviar e-mail de ausência — tentativa recuperável.",
    space,
    userId: notification.userId,
  });

  return "failed";
}

/**
 * Varre todos os Spaces buscando `Notification`s de ausência elegíveis pro
 * e-mail (mais velhas que `emailAfterMinutes` do Space) e processa cada uma.
 * Isolamento em duas camadas, mesmo padrão de `runActivityMonitorSweep`:
 * falha ao processar 1 Space não impede os outros; falha isolada de 1
 * notificação não impede as demais do mesmo Space.
 */
export async function runEmailEscalationSweep(
  now: Date = new Date(),
): Promise<EmailEscalationResult> {
  const result: EmailEscalationResult = {
    checked: 0,
    sent: 0,
    failed: 0,
    skipped: 0,
    errors: [],
  };

  for (const space of SPACE_IDS) {
    try {
      const { emailAfterMinutes } = await getActivityMonitorSettings(space);
      const cutoff = new Date(now.getTime() - emailAfterMinutes * 60_000);

      const eligible = await findEligibleNotificationsForChannel({
        space,
        type: TASK_ACTIVITY_MISSING_EVENT,
        channel: "EMAIL",
        createdBefore: cutoff,
        maxAttempts: MAX_EMAIL_ATTEMPTS,
      });

      for (const notification of eligible) {
        result.checked++;
        try {
          const outcome = await processNotification(notification, space);
          if (outcome === "sent") result.sent++;
          else if (outcome === "failed") result.failed++;
          else result.skipped++;
        } catch (err) {
          result.errors.push(
            `notification ${notification.id} (${space}): ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
          await logWarn({
            scope: "tarefas",
            action: "notification-email",
            message:
              "Falha inesperada ao processar escalada de e-mail de 1 notificação — as demais continuam.",
            space,
            userId: notification.userId,
            error: err,
          });
        }
      }
    } catch (err) {
      result.errors.push(
        `espaço ${space}: ${err instanceof Error ? err.message : String(err)}`,
      );
      await logError({
        scope: "tarefas",
        action: "notification-email",
        message: `Falha ao processar a escalada de e-mail do espaço ${space}.`,
        space,
        error: err,
      });
    }
  }

  return result;
}
