/**
 * Entrega das notificações de negócio do SaaS à equipe da agência
 * (Feature-035): sino sempre (respeitando a preferência da categoria) e e-mail
 * para quem optou em Usuários → Notificações por e-mail.
 *
 * Destinatários (decisão do dono, 2026-11-16): donos humanos ativos do tenant
 * da agência + Masters humanos ativos, sem repetir. Nunca o cliente final,
 * nunca agente de IA. O cliente segue só com os e-mails de `saas-billing/mail.ts`.
 *
 * `notifySaasEvent` nunca lança: chamado depois do commit, uma falha aqui não
 * pode derrubar pagamento, cadastro nem estorno.
 */

import type { PrismaClient } from "@prisma/client";
import { logWarn } from "../observability/logger";
import { createNotificationsIdempotent } from "../notificacoes/repository";
import {
  categoryOfNotificationType,
  filterUsersWithNotificationEnabled,
} from "../notificacoes/preferences";
import { canReceiveEmailNotification } from "../notificacoes/email-permissions";
import {
  markDeliveryFailed,
  markDeliverySent,
  claimDelivery,
  reserveDeliveryAttempt,
} from "../notificacoes/repository";
import { sendEmail } from "../email/sender";
import { getDefaultTenantId } from "../tenant/default";
import { listActiveHumanTenantOwners } from "../tenant/owners";
import { SAAS_SEVERITY, type SaasBusinessEvent } from "./types";

/** Espaço da agência onde os avisos do SaaS moram (o da Gestão SaaS). */
export const SAAS_NOTIFICATION_SPACE = "marketing";

interface Recipient {
  userId: string;
  isMaster: boolean;
}

/** Donos humanos ativos do tenant da agência + Masters humanos, sem repetir. */
export async function listAgencySaasRecipients(
  db: PrismaClient,
  tenantId = getDefaultTenantId(),
): Promise<Recipient[]> {
  const [owners, masters] = await Promise.all([
    listActiveHumanTenantOwners(db, tenantId),
    db.user.findMany({
      where: { isMasterAdmin: true, active: true, kind: "HUMAN" },
      select: { id: true },
    }),
  ]);
  const masterIds = new Set(masters.map((m) => m.id));
  const all = new Set([...owners, ...masterIds]);
  return [...all].map((userId) => ({
    userId,
    isMaster: masterIds.has(userId),
  }));
}

/** Link interno: a Gestão SaaS da organização só abre para Master. */
function hrefFor(recipient: Recipient, organizationId: string): string {
  return recipient.isMaster
    ? `/dashboard/saas/organizacoes/${encodeURIComponent(organizationId)}`
    : "/dashboard";
}

export interface NotifyResult {
  created: number;
  emailed: number;
}

export async function notifySaasEvent(
  db: PrismaClient,
  event: SaasBusinessEvent,
  options: { tenantId?: string } = {},
): Promise<NotifyResult> {
  const result: NotifyResult = { created: 0, emailed: 0 };
  try {
    const tenantId = options.tenantId ?? getDefaultTenantId();
    const recipients = await listAgencySaasRecipients(db, tenantId);
    if (recipients.length === 0) return result;

    const category = categoryOfNotificationType(event.type);
    const allowed = category
      ? new Set(
          await filterUsersWithNotificationEnabled(
            tenantId,
            recipients.map((r) => r.userId),
            category,
          ),
        )
      : new Set(recipients.map((r) => r.userId));
    const targets = recipients.filter((r) => allowed.has(r.userId));
    if (targets.length === 0) return result;

    const dedupKeys = new Map(
      targets.map((r) => [r.userId, `${event.dedupBase}:${r.userId}`]),
    );
    const created = await createNotificationsIdempotent(
      db,
      targets.map((r) => ({
        tenantId,
        space: SAAS_NOTIFICATION_SPACE,
        userId: r.userId,
        type: event.type,
        title: event.title,
        message: event.message,
        entityType: "saas_organization",
        entityId: event.organizationId,
        metadata: {
          severity: SAAS_SEVERITY[event.type],
          href: hrefFor(r, event.organizationId),
        },
        dedupKey: dedupKeys.get(r.userId)!,
      })),
    );
    result.created = created.created;
    result.emailed = await emailOptedIn(db, tenantId, event, [
      ...dedupKeys.values(),
    ]);
  } catch (error) {
    await logWarn({
      scope: "saas-notifications",
      action: "notify-failed",
      message: "Aviso de negócio do SaaS não registrado.",
      error,
      metadata: { type: event.type, organizationId: event.organizationId },
    });
  }
  return result;
}

/**
 * E-mail para quem optou (`saas.business`), uma vez por notificação: a
 * entrega é reservada em `NotificationDelivery` (canal EMAIL) antes do envio.
 */
async function emailOptedIn(
  db: PrismaClient,
  tenantId: string,
  event: SaasBusinessEvent,
  dedupKeys: string[],
): Promise<number> {
  const rows = await db.notification.findMany({
    where: {
      tenantId,
      dedupKey: { in: dedupKeys },
      // Já entregue por e-mail: nem tenta.
      deliveries: { none: { channel: "EMAIL", status: "SENT" } },
    },
    select: {
      id: true,
      deliveries: {
        where: { channel: "EMAIL" },
        select: { id: true, status: true },
      },
      user: {
        select: {
          email: true,
          active: true,
          kind: true,
          emailNotifications: true,
        },
      },
    },
  });
  let sent = 0;
  for (const row of rows) {
    if (!canReceiveEmailNotification(row.user, "saas.business")) continue;
    // Reaproveita a entrega que falhou (nova tentativa) em vez de recriar:
    // `claimDelivery` só para a primeira, sem P2002.
    const delivery =
      row.deliveries[0] ?? (await claimDelivery(row.id, "EMAIL"));
    if (delivery.status === "SENT") continue;
    const reserved = await reserveDeliveryAttempt(delivery.id, {
      maxAttempts: 3,
      leaseMs: 120_000,
    });
    if (!reserved) continue;
    const out = await sendEmail({
      to: row.user.email,
      subject: `LeadForge — ${event.title}`,
      text: `${event.message}\n\nVeja no painel da LeadForge.`,
      html: emailHtml(event),
      senderProfile: "NO_REPLY",
    });
    if (out.success) {
      await markDeliverySent(delivery.id);
      sent += 1;
    } else {
      await markDeliveryFailed(delivery.id, "Falha no envio do e-mail");
    }
  }
  return sent;
}

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

function emailHtml(event: SaasBusinessEvent): string {
  return (
    `<p><strong>${escapeHtml(event.title)}</strong></p>` +
    `<p>${escapeHtml(event.message)}</p>` +
    `<p>Veja no painel da LeadForge.</p>`
  );
}
