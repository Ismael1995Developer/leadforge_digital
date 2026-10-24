/**
 * Invoice do checkout self-service (PR 4E.5) — sob demanda e idempotente.
 *
 * A Invoice só nasce quando o cliente ENTRA no passo de pagamento (nunca ao
 * preencher o formulário): checkout abandonado não gera cobrança, nem escala
 * para somente leitura/suspenso. O valor é o `metadata.purchase.price` que
 * `startAcquisition` congelou — nunca algo enviado pelo navegador.
 *
 * Depois de criada, o pagamento segue o caminho que já existe para toda
 * cobrança: `/cobranca/<shareToken>` → `/api/pagamentos/criar` (reference
 * `invoice:<id>`, chaveado por tentativa) → webhook →
 * `settleInvoiceFromApprovedPayment` → `afterInvoiceSettled` → lifecycle ACTIVE
 * → recorrência 4C. Nada de gateway novo.
 *
 * Idempotência: lock do Deal (`acquireStageTransitionLock`, o mesmo de toda
 * transição) + marco `checkout.invoice_created` (Deal → Invoice). Dois cliques
 * ou duas abas reaproveitam a mesma Invoice PENDING. Invoice cancelada gera
 * uma nova; paga recusa (409).
 */

import { randomUUID } from "node:crypto";
import { ConflictError, NotFoundError } from "@backend/lib/api";
import { prisma } from "@backend/lib/prisma";
import { acquireStageTransitionLock } from "@backend/lib/crm/stage-lock";
import { recordCommercialEventTx } from "@backend/lib/comercial/eventos";
import { operationTimeZone } from "@backend/lib/ciclo-vida/repository";
import { addDaysToDateKey } from "@backend/lib/ciclo-vida/status";
import {
  CHECKOUT_STAGE_SLUG,
  LIFECYCLE_POLICY,
  LIFECYCLE_STAGE_SLUG,
} from "@backend/lib/ciclo-vida/types";
import { BILLING_SPACES } from "@backend/lib/cobranca/repository";
import { dateKeyInTimeZone } from "@backend/lib/shared/dates";
import { isSpaceId } from "@backend/lib/spaces/config";
import { loadCheckoutSession } from "./session";

const TENANT_ID = "leadforge";

export interface CheckoutInvoiceResult {
  invoiceId: string;
  /** Caminho público da cobrança (o token da Invoice é a credencial). */
  chargeUrl: string;
  reused: boolean;
}

const FIRST_CHARGE_LABEL = {
  MONTHLY: "1ª mensalidade",
  YEARLY: "1ª anuidade",
  ONE_TIME: "pagamento único",
} as const;

export async function ensureCheckoutInvoice(
  token: string,
  options: { now?: Date } = {},
): Promise<CheckoutInvoiceResult> {
  const now = options.now ?? new Date();
  const session = await loadCheckoutSession(token);
  if (!session) throw new NotFoundError("Checkout não encontrado.");
  if (session.alreadyActive) {
    throw new ConflictError("Este plano já está ativo.");
  }

  const deal = await prisma.deal.findFirst({
    where: { id: session.dealId, tenantId: TENANT_ID, deletedAt: null },
    select: { id: true, space: true, clientId: true, pipelineId: true },
  });
  if (!deal?.clientId || !isSpaceId(deal.space)) {
    throw new NotFoundError("Checkout não encontrado.");
  }
  const space = deal.space;
  const clientId = deal.clientId;
  if (!BILLING_SPACES.includes(space)) {
    throw new ConflictError("Cobrança indisponível para este espaço.");
  }

  const timeZone = await operationTimeZone();
  const dueKey = addDaysToDateKey(
    dateKeyInTimeZone(now, timeZone),
    LIFECYCLE_POLICY.firstChargeDueDays,
  );

  const outcome = await prisma.$transaction(
    async (tx) => {
      await acquireStageTransitionLock(tx, TENANT_ID, space, deal.id);

      // O ciclo de vida só reconcilia negócios em etapa DO ciclo (ou com teste
      // iniciado); `checkout_iniciado` é a entrada, fora dele. Ao entrar no
      // passo de pagamento o negócio passa a "Aguardando pagamento" — a partir
      // daí o job/webhook do ciclo o conduz até ATIVO.
      const moveToAwaitingPayment = async (): Promise<void> => {
        const current = await tx.deal.findFirst({
          where: { id: deal.id },
          select: { pipelineStage: { select: { slug: true } } },
        });
        if (current?.pipelineStage?.slug !== CHECKOUT_STAGE_SLUG) return;
        if (!deal.pipelineId) return;
        const target = await tx.pipelineStage.findFirst({
          where: {
            pipelineId: deal.pipelineId,
            slug: LIFECYCLE_STAGE_SLUG.AWAITING_PAYMENT,
            active: true,
          },
          select: { id: true, category: true },
        });
        if (!target) return;
        const position = await tx.deal.count({
          where: { stageId: target.id, deletedAt: null },
        });
        await tx.deal.update({
          where: { id: deal.id },
          data: {
            stageId: target.id,
            stage: target.category,
            position,
            nextAction: `Aguardando o pagamento de ${session.packageName}`,
          },
        });
        await recordCommercialEventTx(tx, {
          tenantId: TENANT_ID,
          space,
          type: "deal.stage_changed",
          message: 'Etapa alterada para "Aguardando pagamento" (checkout).',
          dealId: deal.id,
          metadata: { to: target.id, origin: "checkout" },
        });
      };

      const marker = await tx.commercialFlowEvent.findFirst({
        where: {
          tenantId: TENANT_ID,
          space,
          dealId: deal.id,
          type: "checkout.invoice_created",
          invoiceId: { not: null },
        },
        orderBy: { createdAt: "desc" },
        select: { invoiceId: true },
      });
      if (marker?.invoiceId) {
        const existing = await tx.invoice.findFirst({
          where: {
            id: marker.invoiceId,
            tenantId: TENANT_ID,
            space,
            clientId,
            type: "RECEIVABLE",
            deletedAt: null,
          },
          select: { id: true, status: true, shareToken: true },
        });
        if (existing?.status === "PAID") {
          throw new ConflictError("Este plano já está pago.");
        }
        if (existing?.status === "PENDING") {
          const shareToken = existing.shareToken ?? randomUUID();
          if (!existing.shareToken) {
            await tx.invoice.update({
              where: { id: existing.id },
              data: { shareToken },
            });
          }
          await moveToAwaitingPayment();
          return { invoiceId: existing.id, shareToken, reused: true };
        }
        // CANCELLED/removida: a compra recomeça com uma Invoice nova.
      }

      const shareToken = randomUUID();
      const invoice = await tx.invoice.create({
        data: {
          tenantId: TENANT_ID,
          space,
          clientId,
          type: "RECEIVABLE",
          description:
            `${session.packageName} — ${FIRST_CHARGE_LABEL[session.pricePeriod]}`.slice(
              0,
              200,
            ),
          amount: session.amount,
          dueDate: new Date(`${dueKey}T00:00:00.000Z`),
          lineType: "RECURRING_FEE",
          shareToken,
          notes: `Checkout self-service (negócio ${deal.id}).`,
        },
        select: { id: true },
      });
      await recordCommercialEventTx(tx, {
        tenantId: TENANT_ID,
        space,
        type: "checkout.invoice_created",
        message: `Cobrança do checkout gerada (vence ${dueKey.split("-").reverse().join("/")}).`,
        dealId: deal.id,
        invoiceId: invoice.id,
        metadata: { dueDate: dueKey, sitePackageId: session.sitePackageId },
      });
      await moveToAwaitingPayment();
      return { invoiceId: invoice.id, shareToken, reused: false };
    },
    { timeout: 15_000 },
  );

  return {
    invoiceId: outcome.invoiceId,
    chargeUrl: `/cobranca/${outcome.shareToken}`,
    reused: outcome.reused,
  };
}
