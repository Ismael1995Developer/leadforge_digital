/**
 * Pedidos de serviço de cobrança única (Feature-029.4): implantação assistida,
 * treinamento individual… pagos uma vez, à vista (Pix ou cartão).
 *
 * Reaproveita o checkout avulso da LeadForge (`lib/pagamentos`: gateway
 * Mercado Pago da API Orders, tabela `Payment`, webhook e conciliação) pelo
 * mesmo mecanismo do pacote do site (`lib/sitePackages/checkout.ts`): uma
 * referência com prefixo próprio (`saassvc:<orderId>`), um portão que devolve
 * o valor AUTORITATIVO do pedido (nunca o do navegador) e uma baixa idempotente.
 *
 * - O pedido nasce com nome e valor congelados do snapshot da versão da
 *   organização (D28), só para os planos que o serviço aceita.
 * - Idempotente: a mesma chave devolve o mesmo pedido; um pedido aberto por
 *   organização+produto+serviço (índice parcial) — duplo clique e corrida
 *   devolvem o mesmo.
 * - A baixa (`open` → `paid`) é um `updateMany` condicional: webhook repetido,
 *   conciliação e releitura não pagam duas vezes. Valor divergente não dá baixa.
 */

import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@backend/lib/prisma";
import { logCritical } from "@backend/lib/observability/logger";
import { consumeSharedRateLimit } from "../rate-limit-store";
import { parseOfferSnapshot } from "../saas-catalog/publication";
import { loadEffectiveRights } from "../saas-catalog/repository";
import { HolderError, resolveHolder } from "./holder";
import { SaasBillingError } from "./types";
import { idempotencyKeySchema } from "./validation";
import { saasTransaction } from "./transaction";
import { AI_CREDIT_SERVICE_KEY } from "../saas-catalog/types";
import { applyAiLedgerEntryInTx } from "../saas-ai/wallet";
import { notifyLegisproAfterSettlement } from "../saas-legispro-bridge/after-settlement";

export const SERVICE_REFERENCE_PREFIX = "saassvc:";
/** O checkout avulso grava o Payment neste tenant/espaço (receita da LeadForge). */
export const SERVICE_PAYMENT_TENANT = "leadforge";
export const SERVICE_PAYMENT_SPACE = "marketing";

const ORDER_ID = /^[a-zA-Z0-9_-]{8,40}$/;

export function buildServiceReference(orderId: string): string {
  return `${SERVICE_REFERENCE_PREFIX}${orderId}`;
}

export function parseServiceReference(
  reference: string | null | undefined,
): string | null {
  if (!reference?.startsWith(SERVICE_REFERENCE_PREFIX)) return null;
  const id = reference.slice(SERVICE_REFERENCE_PREFIX.length);
  return ORDER_ID.test(id) ? id : null;
}

export const serviceOrderRequestSchema = z
  .object({
    productKey: z.enum(["leadforge_flow", "erp_juridico"]),
    serviceKey: z.string().regex(/^[a-z][a-z0-9_]{1,59}$/),
  })
  .strict();

export interface ServiceOrderView {
  id: string;
  serviceKey: string;
  label: string;
  amountCents: number;
  currency: string;
  status: "open" | "paid" | "cancelled";
  createdAt: string;
  paidAt: string | null;
}

type OrderRow = Prisma.SaasServiceOrderGetPayload<object>;

function view(row: OrderRow): ServiceOrderView {
  return {
    id: row.id,
    serviceKey: row.serviceKey,
    label: row.label,
    amountCents: row.amountCents,
    currency: row.currency,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    paidAt: row.paidAt?.toISOString() ?? null,
  };
}

async function limit(key: string, max: number): Promise<void> {
  const result = await consumeSharedRateLimit(key, max, 60_000);
  if (!result.ok) {
    throw new HolderError(
      "RATE_LIMITED",
      "Muitas tentativas. Tente novamente mais tarde.",
    );
  }
}

/**
 * Cria (ou devolve) o pedido de um serviço para a organização do titular. O
 * valor sai do snapshot da versão vinculada; o corpo só diz qual serviço.
 */
export async function createServiceOrder(
  userId: string,
  input: { body: unknown; idempotencyKey: unknown },
  context: { now: Date },
): Promise<{ created: boolean; order: ServiceOrderView }> {
  const body = serviceOrderRequestSchema.parse(input.body);
  const requestKey = idempotencyKeySchema.parse(input.idempotencyKey);
  const holder = await resolveHolder(userId, { requireTwoFactor: true });
  await limit(`saas-service-order:${userId}`, 10);

  const idempotencyKey = `${holder.organizationId}:${requestKey}`;
  const replay = await prisma.saasServiceOrder.findUnique({
    where: { idempotencyKey },
  });
  if (replay) {
    if (replay.serviceKey !== body.serviceKey) {
      throw new SaasBillingError(
        "IDEMPOTENCY_CONFLICT",
        "a mesma chave foi usada para outro serviço",
      );
    }
    return { created: false, order: view(replay) };
  }

  const binding = await prisma.saasOrganizationProduct.findFirst({
    where: {
      organizationId: holder.organizationId,
      product: { key: body.productKey },
    },
    include: { offerVersion: true },
  });
  if (!binding) {
    throw new SaasBillingError("NOT_BOUND", "produto não vinculado");
  }
  if (!binding.offerVersion.publishedAt) {
    throw new SaasBillingError("VERSION_NOT_PUBLISHED", "versão não publicada");
  }
  const snapshot = parseOfferSnapshot(binding.offerVersion.snapshot);
  const service = snapshot.pricing?.services?.[body.serviceKey];
  if (!service) {
    throw new SaasBillingError("SERVICE_UNKNOWN", "serviço inexistente");
  }
  const rights = await loadEffectiveRights(
    prisma,
    holder.scope,
    body.productKey,
    { now: context.now },
  );
  if (!service.packages.includes(rights.packageCode)) {
    throw new SaasBillingError(
      "SERVICE_NOT_AVAILABLE",
      "este serviço não está disponível no seu plano",
    );
  }

  const open = await prisma.saasServiceOrder.findFirst({
    where: {
      organizationId: holder.organizationId,
      productId: binding.productId,
      serviceKey: body.serviceKey,
      status: "open",
    },
  });
  if (open) return { created: false, order: view(open) };

  try {
    const row = await saasTransaction(prisma, async (tx) => {
      const created = await tx.saasServiceOrder.create({
        data: {
          organizationId: holder.organizationId,
          productId: binding.productId,
          offerVersionId: binding.offerVersionId,
          serviceKey: body.serviceKey,
          label: service.label,
          amountCents: service.amountCents,
          requestedByUserId: holder.userId,
          idempotencyKey,
        },
      });
      await tx.saasBillingEvent.create({
        data: {
          source: "customer",
          dedupKey: `service-order:${created.id}:created`,
          type: "service_order_created",
          actorUserId: holder.userId,
          safeFields: {
            orderId: created.id,
            serviceKey: created.serviceKey,
            amountCents: created.amountCents,
          },
        },
      });
      return created;
    });
    return { created: true, order: view(row) };
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      // Corrida: a outra requisição criou o pedido aberto (ou a mesma chave).
      const winner = await prisma.saasServiceOrder.findFirst({
        where: {
          OR: [
            { idempotencyKey },
            {
              organizationId: holder.organizationId,
              productId: binding.productId,
              serviceKey: body.serviceKey,
              status: "open",
            },
          ],
        },
      });
      if (winner) return { created: false, order: view(winner) };
    }
    throw error;
  }
}

/** Pedidos da organização do titular, mais novos primeiro. */
export async function listServiceOrders(
  userId: string,
): Promise<{ orders: ServiceOrderView[] }> {
  const holder = await resolveHolder(userId, { requireTwoFactor: false });
  const rows = await prisma.saasServiceOrder.findMany({
    where: { organizationId: holder.organizationId },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  return { orders: rows.map(view) };
}

export interface ServiceCheckoutView {
  orderId: string;
  reference: string;
  label: string;
  /** Reais (o CheckoutBrick trabalha em reais). */
  amount: number;
  description: string;
  payerEmail: string | null;
  payerName: string | null;
}

/**
 * Dados da página de pagamento de um pedido ABERTO da organização do titular.
 * `null` quando o pedido não é dela, já foi pago ou cancelado.
 */
export async function getServiceCheckoutView(
  userId: string,
  orderId: string,
): Promise<ServiceCheckoutView | null> {
  if (!ORDER_ID.test(orderId)) return null;
  const holder = await resolveHolder(userId, { requireTwoFactor: false });
  const order = await prisma.saasServiceOrder.findFirst({
    where: { id: orderId, organizationId: holder.organizationId },
  });
  if (!order || order.status !== "open") return null;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, name: true },
  });
  return {
    orderId: order.id,
    reference: buildServiceReference(order.id),
    label: order.label,
    amount: order.amountCents / 100,
    description: `${order.label} — ${holder.organizationName}`,
    payerEmail: user?.email ?? null,
    payerName: user?.name ?? null,
  };
}

export interface ServiceCheckoutGateResult {
  /** A referência é deste domínio (`saassvc:`). */
  recognized: boolean;
  allowed: boolean;
  reason: string | null;
  /** Valor autoritativo em reais; só com `allowed`. */
  amount: number | null;
  description: string | null;
  orderId: string | null;
}

const NOT_MINE: ServiceCheckoutGateResult = {
  recognized: false,
  allowed: true,
  reason: null,
  amount: null,
  description: null,
  orderId: null,
};

/**
 * Portão do `POST /api/pagamentos/criar` para `saassvc:<orderId>`. Referência
 * de outro formato passa intocada (cada domínio responde pela sua). Pedido
 * pago, cancelado ou com pagamento já aprovado é recusado: duas tentativas
 * simultâneas não geram duas cobranças reais.
 */
export async function checkSaasServiceCheckoutGate(
  reference: string | null | undefined,
): Promise<ServiceCheckoutGateResult> {
  if (!reference?.startsWith(SERVICE_REFERENCE_PREFIX)) return NOT_MINE;
  const orderId = parseServiceReference(reference);
  const refuse = (reason: string): ServiceCheckoutGateResult => ({
    recognized: true,
    allowed: false,
    reason,
    amount: null,
    description: null,
    orderId,
  });
  if (!orderId) return refuse("Pedido inválido.");
  const [order, approved] = await Promise.all([
    prisma.saasServiceOrder.findUnique({ where: { id: orderId } }),
    prisma.payment.findFirst({
      where: {
        tenantId: SERVICE_PAYMENT_TENANT,
        reference: buildServiceReference(orderId),
        status: "approved",
      },
      select: { id: true },
    }),
  ]);
  if (!order) return refuse("Pedido não encontrado.");
  if (order.status !== "open" || approved) {
    return refuse("Este pedido já foi pago ou não está mais aberto.");
  }
  return {
    recognized: true,
    allowed: true,
    reason: null,
    amount: order.amountCents / 100,
    description: order.label,
    orderId,
  };
}

/**
 * Baixa do pedido quando o pagamento é aprovado (webhook, releitura ou
 * conciliação — todos passam por `applyGatewayResult`). Idempotente; valor
 * divergente não dá baixa e vira alerta crítico.
 */
export async function settleSaasServiceOrderFromApprovedPayment(
  reference: string | null | undefined,
  paymentId: string | null,
  now: Date = new Date(),
): Promise<boolean> {
  const orderId = parseServiceReference(reference);
  if (!orderId || !paymentId) return false;
  const [order, payment] = await Promise.all([
    prisma.saasServiceOrder.findUnique({ where: { id: orderId } }),
    prisma.payment.findUnique({
      where: { id: paymentId },
      select: { amount: true, status: true, reference: true, tenantId: true },
    }),
  ]);
  if (!order || !payment) return false;
  if (order.status === "paid") return order.paymentId === paymentId;
  if (
    payment.status !== "approved" ||
    payment.reference !== buildServiceReference(orderId) ||
    payment.tenantId !== SERVICE_PAYMENT_TENANT
  ) {
    return false;
  }
  const paidCents = Math.round(Number(payment.amount) * 100);
  if (paidCents !== order.amountCents) {
    await logCritical({
      scope: "pagamentos",
      action: "saas-service-order-amount-mismatch",
      message: "Pagamento aprovado com valor diferente do pedido de serviço.",
      metadata: { orderId, paymentId, paidCents, expected: order.amountCents },
    }).catch(() => undefined);
    return false;
  }
  // Recarga de IA (027.3): pedido cancelado por troca de valor ainda dá baixa
  // se o Pix dele foi pago — o dinheiro entrou, o crédito é devido.
  const isAiCredit = order.serviceKey === AI_CREDIT_SERVICE_KEY;
  let activatedSubscriptionId: string | null = null;
  const settled = await saasTransaction(prisma, async (tx) => {
    // 042.3b: pedido de unidade de extra só dá baixa com a unidade ainda
    // aguardando pagamento; senão (cancelada, assinatura encerrada) o
    // pagamento fica aprovado sem baixa, para a conciliação estornar.
    if (order.addonId) {
      const pending = await tx.saasSubscriptionAddon.count({
        where: { id: order.addonId, status: "scheduled" },
      });
      if (pending === 0) return false;
    }
    const updated = await tx.saasServiceOrder.updateMany({
      where: {
        id: orderId,
        status: isAiCredit ? { in: ["open", "cancelled"] } : "open",
      },
      data: { status: "paid", paymentId, paidAt: now },
    });
    if (updated.count === 0) return false;
    // 042.3b: parte proporcional de um extra paga — a unidade vale já. Mesma
    // transação da baixa: ou os dois acontecem, ou nenhum.
    if (order.addonId) {
      const addon = await tx.saasSubscriptionAddon.findUnique({
        where: { id: order.addonId },
        select: {
          id: true,
          status: true,
          changeId: true,
          subscriptionId: true,
        },
      });
      if (addon?.status === "scheduled") {
        await tx.saasSubscriptionAddon.update({
          where: { id: addon.id },
          data: { status: "active", startedAt: now },
        });
        await tx.saasSubscriptionChange.updateMany({
          where: { id: addon.changeId, status: "scheduled" },
          data: { status: "applied", resolvedAt: now },
        });
        await tx.saasBillingEvent.create({
          data: {
            subscriptionId: addon.subscriptionId,
            source: "provider_webhook",
            dedupKey: `addon-unit:${addon.id}:activated`,
            type: "addon_activated_immediately",
            safeFields: { orderId, paymentId, amountCents: order.amountCents },
          },
        });
        activatedSubscriptionId = addon.subscriptionId;
      }
    }
    if (isAiCredit) {
      await applyAiLedgerEntryInTx(tx, {
        organizationId: order.organizationId,
        kind: "credit_purchase",
        amountCents: order.amountCents,
        idempotencyKey: `topup:${orderId}`,
        reason: order.label,
        meta: { orderId, paymentId },
      });
    }
    await tx.saasBillingEvent.create({
      data: {
        source: "provider_webhook",
        dedupKey: `service-order:${orderId}:paid`,
        type: "service_order_paid",
        safeFields: {
          orderId,
          serviceKey: order.serviceKey,
          amountCents: order.amountCents,
          paymentId,
        },
      },
    });
    return true;
  });
  // Depois do commit: o LegisPro recebe o limite novo sem esperar o job.
  if (settled && activatedSubscriptionId) {
    notifyLegisproAfterSettlement(activatedSubscriptionId);
  }
  return settled;
}

/** Ids dos pagamentos aprovados de pedidos que ainda não deram baixa. */
export async function unsettledServicePaymentIds(
  approved: readonly { id: string; reference: string | null }[],
): Promise<Set<string>> {
  const mine = approved.filter((p) => parseServiceReference(p.reference));
  if (mine.length === 0) return new Set();
  const paid = await prisma.saasServiceOrder.findMany({
    where: { paymentId: { in: mine.map((p) => p.id) } },
    select: { paymentId: true },
  });
  const settled = new Set(paid.map((row) => row.paymentId));
  return new Set(mine.filter((p) => !settled.has(p.id)).map((p) => p.id));
}
