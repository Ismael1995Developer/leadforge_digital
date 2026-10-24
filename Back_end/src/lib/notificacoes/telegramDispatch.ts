/**
 * Entrega pelo Telegram da Central de Notificações — canal TELEGRAM, pelo bot
 * nativo (`lib/telegram/bot-api.ts`). Mesmo desenho do `emailDispatch.ts`: a
 * `Notification` continua sendo a fonte de verdade, e o Telegram é só mais
 * um jeito de ENTREGAR o que já foi persistido.
 *
 * Primeira (e por ora única) notificação entregue aqui: ausência de atividade
 * (`task.activity_missing`) — a pessoa está na jornada sem tarefa em
 * andamento. É pessoal (vai para quem está parado, e o chat é DELE), já nasce
 * deduplicada por episódio, e a ausência pode ser revalidada no momento do
 * envio.
 *
 * Quando: na primeira varredura depois de criada a notificação — sem a
 * espera do e-mail (`emailAfterMinutes`). O e-mail é a escalada; o Telegram é
 * o aviso no canal que a própria pessoa conectou.
 *
 * Por notificação elegível:
 *   1. a ausência AINDA é este episódio? (`isActivityStillIdle`, a mesma
 *      checagem do e-mail) — senão, não envia nada "velho";
 *   2. `claimDelivery(…, "TELEGRAM")` — uma linha por notificação+canal;
 *   3. `reserveDeliveryAttempt` — compare-and-swap: duas varreduras ao mesmo
 *      tempo nunca enviam a mesma notificação duas vezes;
 *   4. destino SÓ por `User.telegramChatId` persistido. Sem chat, inativo ou
 *      inexistente = não entregável (tentativas esgotadas de saída), nunca
 *      erro sistêmico;
 *   5. `sendMessage` e o desfecho:
 *      - 403/400 (bot bloqueado, chat inexistente) → não entregável;
 *      - 429 (limite do Telegram) → falha recuperável, e a varredura PARA;
 *      - 401/404 (token recusado) → falha recuperável, e a varredura PARA —
 *        é configuração, não adianta seguir gastando tentativas;
 *      - 5xx, rede, tempo esgotado → falha recuperável (retry, até 3).
 *
 * Falha aqui nunca toca a `Notification`, o `UserActivityAlert` nem a
 * entrega de outro canal: cada canal tem a sua linha de `NotificationDelivery`.
 * Logs: só `userId`, Space e o código de erro da Bot API — nunca chatId,
 * texto da mensagem ou token.
 */

import type { Notification } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { SPACE_IDS, type SpaceId } from "@backend/lib/spaces/config";
import { logError, logWarn } from "@backend/lib/observability/logger";
import { TASK_ACTIVITY_MISSING_EVENT } from "@backend/lib/tarefas/activity-monitor";
import {
  sendTelegramMessage,
  telegramBotToken,
  type TelegramCallResult,
  type TelegramFetch,
} from "@backend/lib/telegram/bot-api";
import { isActivityStillIdle, meuDiaUrl, readMetadata } from "./emailDispatch";
import {
  claimDelivery,
  findEligibleNotificationsForChannel,
  markDeliveryFailed,
  markDeliverySent,
  markDeliveryUndeliverable,
  reserveDeliveryAttempt,
} from "./repository";

export const MAX_TELEGRAM_ATTEMPTS = 3;
/** Intervalo mínimo entre duas tentativas da mesma entrega. */
export const TELEGRAM_RETRY_LEASE_MS = 2 * 60_000;
/** Notificação mais velha que isto não é mais reavaliada para o Telegram. */
export const TELEGRAM_MAX_AGE_MS = 24 * 60 * 60_000;
/** Folga dentro do `maxDuration` (60 s) da rota de cron. */
export const TELEGRAM_SWEEP_BUDGET_MS = 45_000;

export type TelegramHaltReason =
  | "rate_limited"
  | "bot_unauthorized"
  | "time_budget";

export interface TelegramDispatchResult {
  checked: number;
  sent: number;
  failed: number;
  /** Ausência encerrada, já entregue, esgotada ou não entregável. */
  skipped: number;
  /** Sem `TELEGRAM_BOT_TOKEN`: nada foi lido nem gravado. */
  disabled: boolean;
  /** A varredura parou antes do fim — o resto fica para a próxima. */
  halted: TelegramHaltReason | null;
  errors: string[];
}

/** Texto da mensagem: o que a própria notificação já diz, mais o link. */
export function activityMissingTelegramText(
  notification: Pick<Notification, "title" | "message">,
  link: string,
): string {
  return `${notification.title}\n\n${notification.message}\n\nAbrir Meu dia: ${link}`;
}

type SendClass = "sent" | "undeliverable" | "retry" | TelegramHaltReason;

/** O que fazer com a resposta da Bot API. Exportada para teste. */
export function classifyTelegramSend(
  res: TelegramCallResult<unknown>,
): Exclude<SendClass, "time_budget"> {
  if (res.ok) return "sent";
  switch (res.errorCode) {
    case 400:
    case 403:
      return "undeliverable";
    case 429:
      return "rate_limited";
    case 401:
    case 404:
      return "bot_unauthorized";
    default:
      return "retry";
  }
}

interface ProcessResult {
  outcome: "sent" | "failed" | "skipped";
  halt?: TelegramHaltReason;
}

async function processNotification(
  notification: Notification,
  space: SpaceId,
  now: Date,
  fetchImpl: TelegramFetch | undefined,
): Promise<ProcessResult> {
  const metadata = readMetadata(notification);
  if (!metadata.idleSince) return { outcome: "skipped" };
  const stillIdle = await isActivityStillIdle(
    notification.userId,
    space,
    metadata.idleSince,
  );
  if (!stillIdle) return { outcome: "skipped" };

  const delivery = await claimDelivery(notification.id, "TELEGRAM");
  const reserved = await reserveDeliveryAttempt(delivery.id, {
    maxAttempts: MAX_TELEGRAM_ATTEMPTS,
    leaseMs: TELEGRAM_RETRY_LEASE_MS,
    now,
  });
  if (!reserved) return { outcome: "skipped" };

  const user = await prisma.user.findUnique({
    where: { id: notification.userId },
    select: { active: true, kind: true, telegramChatId: true },
  });
  // Usuário de IA nunca recebe notificação, em canal nenhum — mesmo que um
  // chat tenha sido vinculado à conta dele.
  if (!user || !user.active || user.kind === "AI" || !user.telegramChatId) {
    await markDeliveryUndeliverable(
      delivery.id,
      !user
        ? "Usuário não encontrado"
        : !user.active
          ? "Usuário inativo"
          : user.kind === "AI"
            ? "Usuário de IA não recebe notificação"
            : "Usuário sem Telegram conectado",
      MAX_TELEGRAM_ATTEMPTS,
    );
    return { outcome: "skipped" };
  }

  const res = await sendTelegramMessage(
    user.telegramChatId,
    activityMissingTelegramText(notification, meuDiaUrl()),
    { fetchImpl },
  );
  const kind = classifyTelegramSend(res);
  if (kind === "sent") {
    await markDeliverySent(delivery.id);
    return { outcome: "sent" };
  }

  const error = res.ok ? "" : res.error;
  const errorCode = res.ok ? null : (res.errorCode ?? null);
  if (kind === "undeliverable") {
    await markDeliveryUndeliverable(delivery.id, error, MAX_TELEGRAM_ATTEMPTS);
    await logWarn({
      scope: "tarefas",
      action: "notification-telegram",
      message: "Telegram recusou o chat — entrega marcada como não entregável.",
      space,
      userId: notification.userId,
      metadata: { errorCode },
    });
    return { outcome: "skipped" };
  }

  await markDeliveryFailed(delivery.id, error);
  const lastAttempt = delivery.attempts + 1 >= MAX_TELEGRAM_ATTEMPTS;
  await (lastAttempt ? logError : logWarn)({
    scope: "tarefas",
    action: "notification-telegram",
    message: lastAttempt
      ? "Falha ao enviar aviso de ausência pelo Telegram — tentativas esgotadas."
      : "Falha ao enviar aviso de ausência pelo Telegram — tentativa recuperável.",
    space,
    userId: notification.userId,
    metadata: { errorCode },
  });
  return {
    outcome: "failed",
    ...(kind === "retry" ? {} : { halt: kind }),
  };
}

/**
 * Varre os Spaces e entrega pelo Telegram os avisos de ausência elegíveis.
 * Isolamento igual ao do e-mail: falha em 1 Space não impede os outros, e
 * falha inesperada em 1 notificação não impede as demais.
 */
export async function runTelegramDispatchSweep(
  opts: { now?: Date; fetchImpl?: TelegramFetch; budgetMs?: number } = {},
): Promise<TelegramDispatchResult> {
  const now = opts.now ?? new Date();
  const result: TelegramDispatchResult = {
    checked: 0,
    sent: 0,
    failed: 0,
    skipped: 0,
    disabled: false,
    halted: null,
    errors: [],
  };
  // Desligado, não quebrado: sem token não há o que entregar, e gastar
  // tentativas agora esgotaria entregas que funcionariam depois do ajuste.
  if (!telegramBotToken()) return { ...result, disabled: true };

  const startedAt = Date.now();
  const budgetMs = opts.budgetMs ?? TELEGRAM_SWEEP_BUDGET_MS;

  sweep: for (const space of SPACE_IDS) {
    try {
      const eligible = await findEligibleNotificationsForChannel({
        space,
        type: TASK_ACTIVITY_MISSING_EVENT,
        channel: "TELEGRAM",
        createdBefore: now,
        createdAfter: new Date(now.getTime() - TELEGRAM_MAX_AGE_MS),
        maxAttempts: MAX_TELEGRAM_ATTEMPTS,
      });

      for (const notification of eligible) {
        if (Date.now() - startedAt > budgetMs) {
          result.halted = "time_budget";
          break sweep;
        }
        result.checked++;
        try {
          const processed = await processNotification(
            notification,
            space,
            now,
            opts.fetchImpl,
          );
          result[processed.outcome]++;
          if (processed.halt) {
            result.halted = processed.halt;
            break sweep;
          }
        } catch (err) {
          result.errors.push(
            `notification ${notification.id} (${space}): ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
          await logWarn({
            scope: "tarefas",
            action: "notification-telegram",
            message:
              "Falha inesperada ao entregar 1 notificação pelo Telegram — as demais continuam.",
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
        action: "notification-telegram",
        message: `Falha ao processar a entrega pelo Telegram do espaço ${space}.`,
        space,
        error: err,
      });
    }
  }

  return result;
}
