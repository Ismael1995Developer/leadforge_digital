/**
 * Preferências do sino POR USUÁRIO (FIX.11).
 *
 * O usuário liga/desliga CATEGORIAS de notificação. A tabela
 * (`UserNotificationPreference`) guarda só o override explícito; sem linha vale
 * o default daqui. O produtor consulta a preferência ANTES de criar — o que o
 * usuário desligou nunca é criado para depois ser escondido.
 *
 * Fora do sistema, de propósito:
 *  - `system.critical` (alerta operacional obrigatório do dono — FIX.10);
 *    não tem categoria, então nenhuma preferência o alcança;
 *  - `User.emailNotifications`: é o opt-in do canal e-mail, outra coisa.
 *
 * Tudo é escopado por tenant + usuário. `userId` e `tenantId` NUNCA vêm do
 * corpo de uma requisição: quem chama (a rota) os tira da sessão.
 */

import { z } from "zod";
import { prisma } from "@backend/lib/prisma";
import { BadRequestError } from "@backend/lib/api-errors";

export interface NotificationCategory {
  key: string;
  label: string;
  description: string;
  defaultEnabled: boolean;
  /** `Notification.type` que pertence à categoria: igual ao valor, ou começando por `prefix`. */
  types: readonly string[];
  prefix?: string;
}

export const NOTIFICATION_CATEGORIES = [
  {
    key: "task.activity_missing",
    label: "Sem atividade registrada",
    description:
      "Aviso quando você está em jornada sem nenhuma tarefa em andamento.",
    // Era a fonte do spam (um aviso por espaço, a cada episódio): opt-in.
    defaultEnabled: false,
    types: ["task.activity_missing"],
  },
  {
    key: "task.overdue",
    label: "Tarefas atrasadas",
    description: "Aviso diário de tarefa sua com prazo vencido e ainda aberta.",
    defaultEnabled: true,
    types: ["task.overdue"],
  },
  {
    key: "weekly_target",
    label: "Metas semanais",
    description:
      "Ritmo abaixo da meta, dia sem horas, saldo no fim da semana e meta concluída.",
    defaultEnabled: true,
    types: [],
    prefix: "weekly_target.",
  },
  {
    key: "ticket",
    label: "Alertas de chamados e SLA",
    description:
      "Novos chamados, aprovações, riscos e estouros de prazo da fila.",
    defaultEnabled: true,
    types: [],
    prefix: "ticket.",
  },
  // Feature-035. Vem ANTES da categoria `saas` (o tipo exato ganha do prefixo):
  // Pix gerado e ainda aberto é o aviso que mais faz barulho — desligado.
  {
    key: "saas.pix_pending",
    label: "SaaS — Pix aguardando pagamento",
    description:
      "Um aviso por cobrança quando o cliente gera um Pix e ainda não pagou.",
    defaultEnabled: false,
    types: ["saas.pix_pending"],
  },
  {
    key: "saas",
    label: "SaaS — clientes e cobrança",
    description:
      "Cadastro, pagamento, Pix vencido, recusa de cartão, estorno, encerramento e acesso ao LegisPro.",
    defaultEnabled: true,
    types: [],
    prefix: "saas.",
  },
] as const satisfies readonly NotificationCategory[];

export type NotificationCategoryKey =
  (typeof NOTIFICATION_CATEGORIES)[number]["key"];

const BY_KEY = new Map<string, NotificationCategory>(
  NOTIFICATION_CATEGORIES.map((c) => [c.key, c]),
);

export function isNotificationCategoryKey(
  value: unknown,
): value is NotificationCategoryKey {
  return typeof value === "string" && BY_KEY.has(value);
}

/** Corpo do PUT de preferências — Next e NestJS compartilham o mesmo schema. */
export const notificationPreferenceBodySchema = z
  .object({
    type: z
      .string()
      .refine(isNotificationCategoryKey, "Tipo de notificação desconhecido."),
    enabled: z.boolean(),
  })
  .strict();

/** Categoria de um `Notification.type`, ou `null` se não é configurável (ex.: `system.critical`). */
export function categoryOfNotificationType(
  type: string,
): NotificationCategoryKey | null {
  for (const category of NOTIFICATION_CATEGORIES) {
    const c = category as NotificationCategory;
    if (c.types.includes(type)) return category.key;
    if (c.prefix && type.startsWith(c.prefix)) return category.key;
  }
  return null;
}

export function defaultEnabledFor(category: NotificationCategoryKey): boolean {
  return (BY_KEY.get(category) as NotificationCategory).defaultEnabled;
}

/** `userId → categoria → ligado?`, já com o default aplicado. */
export type ResolvedPreferences = Map<string, Map<string, boolean>>;

/**
 * Carrega, EM LOTE (uma consulta), as preferências de vários usuários — para
 * cron/varredura nunca consultar por usuário dentro do laço.
 */
export async function loadNotificationPreferences(
  tenantId: string,
  userIds: readonly string[],
  categories: readonly NotificationCategoryKey[] = NOTIFICATION_CATEGORIES.map(
    (c) => c.key,
  ),
): Promise<ResolvedPreferences> {
  const resolved: ResolvedPreferences = new Map();
  const unique = [...new Set(userIds)];
  for (const id of unique) {
    resolved.set(
      id,
      new Map(categories.map((key) => [key, defaultEnabledFor(key)])),
    );
  }
  if (unique.length === 0) return resolved;

  const overrides = await prisma.userNotificationPreference.findMany({
    where: { tenantId, userId: { in: unique }, type: { in: [...categories] } },
    select: { userId: true, type: true, enabled: true },
  });
  for (const row of overrides) {
    resolved.get(row.userId)?.set(row.type, row.enabled);
  }
  return resolved;
}

/** Subconjunto de `userIds` que quer receber `category` (lote, uma consulta). */
export async function filterUsersWithNotificationEnabled(
  tenantId: string,
  userIds: readonly string[],
  category: NotificationCategoryKey,
): Promise<string[]> {
  const prefs = await loadNotificationPreferences(tenantId, userIds, [
    category,
  ]);
  return [...prefs.entries()]
    .filter(([, byCategory]) => byCategory.get(category) === true)
    .map(([userId]) => userId);
}

export async function isNotificationEnabled(
  tenantId: string,
  userId: string,
  category: NotificationCategoryKey,
): Promise<boolean> {
  return (
    (await filterUsersWithNotificationEnabled(tenantId, [userId], category))
      .length === 1
  );
}

export interface NotificationPreferenceItem {
  key: NotificationCategoryKey;
  label: string;
  description: string;
  enabled: boolean;
}

/** O que a tela mostra: só categorias que existem, com o valor efetivo. */
export async function listNotificationPreferences(
  tenantId: string,
  userId: string,
): Promise<NotificationPreferenceItem[]> {
  const prefs = (await loadNotificationPreferences(tenantId, [userId])).get(
    userId,
  );
  return NOTIFICATION_CATEGORIES.map((c) => ({
    key: c.key,
    label: c.label,
    description: c.description,
    enabled: prefs?.get(c.key) ?? c.defaultEnabled,
  }));
}

/**
 * Grava a preferência do PRÓPRIO usuário. Categoria fora da allowlist é
 * recusada. Idempotente (upsert pela unique tenant+usuário+categoria).
 */
export async function setNotificationPreference(
  tenantId: string,
  userId: string,
  category: string,
  enabled: boolean,
): Promise<void> {
  if (!isNotificationCategoryKey(category)) {
    throw new BadRequestError("Tipo de notificação desconhecido.");
  }
  await prisma.userNotificationPreference.upsert({
    where: { tenantId_userId_type: { tenantId, userId, type: category } },
    create: { tenantId, userId, type: category, enabled },
    update: { enabled },
  });
}
