/**
 * Permissão de notificação por e-mail POR USUÁRIO (`User.emailNotifications`).
 *
 * Regra do proprietário (2026-10-13): lembrete automático por e-mail só chega
 * a quem o admin habilitou, notificação por notificação — e NUNCA a um usuário
 * de IA, que não lê caixa de entrada. A lista é uma permissão, como
 * `whatsappSpaces`: nasce vazia (ninguém recebe) e só o admin a altera, em
 * Usuários.
 *
 * Aqui entram apenas os e-mails que o sistema manda a um USUÁRIO INTERNO pela
 * identidade dele. Ficam de fora, de propósito:
 * - e-mails de chamado (abertura, fila, aprovação, SLA…): seguem a
 *   configuração própria de Tickets e da Central de e-mail;
 * - e-mails ao cliente, ao solicitante ou a uma caixa configurada;
 * - redefinição de senha: é pedida pelo próprio usuário.
 *
 * As chaves são `EmailEventKey` da Central (`lib/email/events.ts`) — o rótulo
 * e a descrição vêm de lá, para a tela de Usuários e a Central falarem a mesma
 * língua. Módulo puro: sem Prisma, importável por componente client.
 */

import { EMAIL_EVENTS, type EmailEventKey } from "@backend/lib/email/events";

export const USER_EMAIL_NOTIFICATIONS = [
  "activity.missing_task",
  "editorial.reminder",
  "saas.business",
] as const satisfies readonly EmailEventKey[];

export type UserEmailNotificationKey =
  (typeof USER_EMAIL_NOTIFICATIONS)[number];

export function isUserEmailNotificationKey(
  value: string,
): value is UserEmailNotificationKey {
  return (USER_EMAIL_NOTIFICATIONS as readonly string[]).includes(value);
}

/** Opções da tela de Usuários, na ordem do catálogo. */
export const USER_EMAIL_NOTIFICATION_OPTIONS: readonly {
  key: UserEmailNotificationKey;
  label: string;
  description: string;
}[] = USER_EMAIL_NOTIFICATIONS.map((key) => ({
  key,
  label: EMAIL_EVENTS[key].label,
  description: EMAIL_EVENTS[key].description,
}));

/** Filtro Prisma dos usuários que podem receber `key` por e-mail. */
export function emailNotificationRecipientWhere(key: UserEmailNotificationKey) {
  return {
    active: true,
    kind: "HUMAN" as const,
    emailNotifications: { has: key },
  };
}

/**
 * O usuário pode receber esta notificação por e-mail? Conta desligada e conta
 * de IA nunca; as demais só com a permissão marcada. Chave gravada que saiu do
 * catálogo não concede nada.
 */
export function canReceiveEmailNotification(
  user: {
    active: boolean;
    kind: "HUMAN" | "AI";
    emailNotifications: readonly string[];
  },
  key: UserEmailNotificationKey,
): boolean {
  return (
    user.active &&
    user.kind === "HUMAN" &&
    user.emailNotifications.includes(key)
  );
}

/**
 * Motivo (curto, sem dado pessoal) de um e-mail não sair — vai para
 * `NotificationDelivery.error`. `null` = pode enviar.
 */
export function emailNotificationBlockReason(
  user: {
    active: boolean;
    kind: "HUMAN" | "AI";
    emailNotifications: readonly string[];
  },
  key: UserEmailNotificationKey,
): string | null {
  if (!user.active) return "Usuário inativo";
  if (user.kind === "AI") return "Usuário de IA não recebe notificação";
  if (!user.emailNotifications.includes(key)) {
    return "Notificação por e-mail não habilitada para o usuário";
  }
  return null;
}
