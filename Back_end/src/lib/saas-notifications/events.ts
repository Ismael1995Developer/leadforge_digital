/**
 * Eventos de negócio do SaaS (Feature-035): quem emite e com que texto.
 *
 * - `runSaasBusinessNotices`: varredura idempotente da cobrança (pago, Pix
 *   pendente/vencido, recusa, encerramento), no mesmo molde e com os mesmos
 *   gatilhos de `runBillingNotices` (depois de webhook, conciliação e refresh,
 *   e no job de hora em hora). Repetir não duplica: a chave é a cobrança ou a
 *   tentativa.
 * - `notifySignupCompleted`, `notifyRefundRequested`, `notifyLegisproSync`:
 *   chamados depois do commit pelo cadastro, pelo pedido de estorno e pela
 *   ponte.
 *
 * Texto: produto, organização, rótulo comercial do plano e valor. Nunca CPF,
 * e-mail, telefone, token ou id do Mercado Pago.
 */

import type { PrismaClient } from "@prisma/client";
import { loadPackageLabels } from "../saas-catalog/package-labels";
import { billingBrand, brl } from "../saas-billing/format";
import { notifySaasEvent } from "./notify";
import type { SaasBusinessEvent } from "./types";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Troca de forma de pagamento não é falha (mesma regra de `mail.ts`). */
const NOT_A_FAILURE = ["method_changed", "link_expired"];

interface ChargeContext {
  organizationId: string;
  organizationName: string;
  productKey: string;
  packageLabel: string;
  amountCents: number;
}

async function chargeContext(
  db: PrismaClient,
  chargeId: string,
  labels: Record<string, string>,
): Promise<ChargeContext | null> {
  const charge = await db.saasCharge.findUnique({
    where: { id: chargeId },
    select: {
      amountCents: true,
      packageCode: true,
      subscription: {
        select: {
          organizationId: true,
          organization: { select: { name: true } },
          product: { select: { key: true } },
        },
      },
    },
  });
  if (!charge) return null;
  return {
    organizationId: charge.subscription.organizationId,
    organizationName: charge.subscription.organization.name,
    productKey: charge.subscription.product.key,
    packageLabel: labels[charge.packageCode] ?? charge.packageCode,
    amountCents: charge.amountCents,
  };
}

const line = (c: ChargeContext) =>
  `${billingBrand(c.productKey)} · plano ${c.packageLabel} · ${brl(c.amountCents)}.`;

export interface BusinessNoticeSummary {
  events: number;
}

/** Nunca lança. `subscriptionId` restringe a uma assinatura. */
export async function runSaasBusinessNotices(
  db: PrismaClient,
  options: { now?: Date; subscriptionId?: string; limit?: number } = {},
): Promise<BusinessNoticeSummary> {
  const now = options.now ?? new Date();
  const take = options.limit ?? 200;
  const scope = options.subscriptionId
    ? { subscriptionId: options.subscriptionId }
    : {};
  const events: SaasBusinessEvent[] = [];
  try {
    const labels = await loadPackageLabels(db);

    // Pago (primeiro pagamento e renovações), últimos 7 dias.
    const paid = await db.saasCharge.findMany({
      where: {
        status: "paid",
        paidAt: { gte: new Date(now.getTime() - 7 * DAY_MS) },
        ...scope,
      },
      select: { id: true },
      take,
    });
    for (const charge of paid) {
      const c = await chargeContext(db, charge.id, labels);
      if (!c) continue;
      events.push({
        type: "saas.subscription_paid",
        dedupBase: `saas:paid:${charge.id}`,
        organizationId: c.organizationId,
        title: `Pagamento recebido: ${c.organizationName}`,
        message: `${line(c)} Assinatura em dia.`,
      });
    }

    // Pix gerado e ainda aberto: um por cobrança (nunca um por consulta).
    const pending = await db.saasPaymentAttempt.findMany({
      where: {
        status: "pending",
        paymentMethod: "pix",
        charge: { status: "open" },
        ...scope,
      },
      select: { chargeId: true },
      distinct: ["chargeId"],
      take,
    });
    for (const attempt of pending) {
      const c = await chargeContext(db, attempt.chargeId, labels);
      if (!c) continue;
      events.push({
        type: "saas.pix_pending",
        dedupBase: `saas:pix-pending:${attempt.chargeId}`,
        organizationId: c.organizationId,
        title: `Pix aguardando pagamento: ${c.organizationName}`,
        message: `${line(c)} Pix gerado, ainda não pago.`,
      });
    }

    // Pix vencido e recusa, numa cobrança ainda aberta, últimos 3 dias.
    const failed = await db.saasPaymentAttempt.findMany({
      where: {
        status: { in: ["expired", "rejected"] },
        updatedAt: { gte: new Date(now.getTime() - 3 * DAY_MS) },
        charge: { status: "open" },
        OR: [{ failureCode: null }, { failureCode: { notIn: NOT_A_FAILURE } }],
        ...scope,
      },
      select: { id: true, chargeId: true, status: true, paymentMethod: true },
      take,
    });
    for (const attempt of failed) {
      const c = await chargeContext(db, attempt.chargeId, labels);
      if (!c) continue;
      const expiredPix =
        attempt.status === "expired" && attempt.paymentMethod === "pix";
      events.push(
        expiredPix
          ? {
              type: "saas.pix_expired",
              dedupBase: `saas:pix-expired:${attempt.id}`,
              organizationId: c.organizationId,
              title: `Pix vencido sem pagamento: ${c.organizationName}`,
              message: `${line(c)} O cliente pode gerar outro Pix.`,
            }
          : {
              type: "saas.payment_failed",
              dedupBase: `saas:pay-fail:${attempt.id}`,
              organizationId: c.organizationId,
              title: `Pagamento não aprovado: ${c.organizationName}`,
              message: `${line(c)} O pagamento foi recusado ou expirou.`,
            },
      );
    }

    // Encerramento efetivado (decisão do dono: não há pedido de cancelamento).
    const ended = await db.saasSubscription.findMany({
      where: {
        status: { in: ["ended", "refunded"] },
        updatedAt: { gte: new Date(now.getTime() - 7 * DAY_MS) },
        ...(options.subscriptionId ? { id: options.subscriptionId } : {}),
      },
      select: {
        id: true,
        status: true,
        organizationId: true,
        packageCode: true,
        organization: { select: { name: true } },
        product: { select: { key: true } },
      },
      take,
    });
    for (const sub of ended) {
      const why =
        sub.status === "refunded"
          ? "encerrada por estorno"
          : "encerrada (fim do período ou falta de pagamento)";
      events.push({
        type: "saas.subscription_cancelled",
        dedupBase: `saas:cancel:${sub.id}:${sub.status}`,
        organizationId: sub.organizationId,
        title: `Assinatura encerrada: ${sub.organization.name}`,
        message: `${billingBrand(sub.product.key)} · plano ${labels[sub.packageCode] ?? sub.packageCode}. Assinatura ${why}.`,
      });
    }

    for (const event of events) await notifySaasEvent(db, event);
  } catch {
    // Nunca lança: o próximo gatilho tenta de novo (chaves idempotentes).
  }
  return { events: events.length };
}

/** Cadastro concluído com organização provisionada. */
export async function notifySignupCompleted(
  db: PrismaClient,
  input: { organizationId: string; productKey: string },
): Promise<void> {
  try {
    const org = await db.saasOrganization.findUnique({
      where: { id: input.organizationId },
      select: { name: true },
    });
    if (!org) return;
    await notifySaasEvent(db, {
      type: "saas.signup_completed",
      dedupBase: `saas:signup:${input.organizationId}`,
      organizationId: input.organizationId,
      title: `Novo cliente SaaS: ${org.name}`,
      message: `${billingBrand(input.productKey)} · cadastro concluído e organização criada.`,
    });
  } catch {
    // nunca lança
  }
}

/** Pedido de estorno do titular (o Master decide na Gestão SaaS). */
export async function notifyRefundRequested(
  db: PrismaClient,
  input: { refundRequestId: string },
): Promise<void> {
  try {
    const request = await db.saasRefundRequest.findUnique({
      where: { id: input.refundRequestId },
      select: { chargeId: true, amountCents: true },
    });
    if (!request) return;
    const labels = await loadPackageLabels(db);
    const c = await chargeContext(db, request.chargeId, labels);
    if (!c) return;
    await notifySaasEvent(db, {
      type: "saas.refund_requested",
      dedupBase: `saas:refund:${input.refundRequestId}`,
      organizationId: c.organizationId,
      title: `Pedido de estorno: ${c.organizationName}`,
      message: `${billingBrand(c.productKey)} · plano ${c.packageLabel} · ${brl(request.amountCents)}. Decida na Gestão SaaS.`,
    });
  } catch {
    // nunca lança
  }
}

/** Resultado da ponte do LegisPro que interessa à equipe. */
export async function notifyLegisproSync(
  db: PrismaClient,
  input: {
    organizationId: string;
    outcome: "provisioned" | "email_not_sent" | "failed";
    now?: Date;
  },
): Promise<void> {
  try {
    const org = await db.saasOrganization.findUnique({
      where: { id: input.organizationId },
      select: { name: true },
    });
    if (!org) return;
    if (input.outcome === "provisioned") {
      await notifySaasEvent(db, {
        type: "saas.legispro_provisioned",
        dedupBase: `saas:legispro:${input.organizationId}:ok`,
        organizationId: input.organizationId,
        title: `LegisPro pronto: ${org.name}`,
        message: "Escritório criado no LegisPro e acesso enviado ao titular.",
      });
      return;
    }
    // Uma falha por organização por dia: o retry da ponte não repete o aviso.
    const day = (input.now ?? new Date()).toISOString().slice(0, 10);
    await notifySaasEvent(db, {
      type: "saas.legispro_provision_failed",
      dedupBase: `saas:legispro:${input.organizationId}:fail:${day}`,
      organizationId: input.organizationId,
      title: `Falha no acesso ao LegisPro: ${org.name}`,
      message:
        input.outcome === "email_not_sent"
          ? "Escritório criado no LegisPro, mas o e-mail de acesso do titular não foi enviado."
          : "A ponte não conseguiu sincronizar o escritório no LegisPro; ela tenta de novo sozinha.",
    });
  } catch {
    // nunca lança
  }
}
