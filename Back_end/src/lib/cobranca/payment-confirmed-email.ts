/**
 * Confirmação de pagamento (`billing.payment_confirmed`) — recibo após Invoice PAID.
 *
 * Idempotência: `CommercialFlowEvent` `billing.payment_confirmed_sent` +
 * metadata `{ invoiceId }`. Best-effort: nunca propaga falha (baixa já commitada).
 */

import { prisma } from "@backend/lib/prisma";
import { getSpace, isSpaceId, type SpaceId } from "@backend/lib/spaces/config";
import { getSpaceLogo } from "@backend/lib/marca/repository";
import { getClientLogoForEmbedding } from "@backend/lib/marca/client-brand";
import { sendAutomaticEmail } from "@backend/lib/email/automatic-delivery";
import { resolveClientPrimaryEmail } from "@backend/lib/email/functional-recipients";
import { renderPaymentConfirmedForDispatch } from "@backend/lib/email/templates/render-dispatch";
import { logWarn } from "@backend/lib/observability/logger";
/** Contexto mínimo — espelha InvoiceSettledContext sem import circular. */
export type PaymentConfirmedSettlementContext = {
  id: string;
  tenantId: string;
  space: string;
  clientId: string | null;
};
import {
  type PaymentConfirmedEmailParams,
  paymentConfirmedEmail,
} from "@backend/lib/cobranca/payment-confirmed-renderer";

function baseUrl(): string {
  return (
    process.env.NEXT_PUBLIC_BASE_URL?.replace(/\/$/, "") ||
    "https://leadforgedigital.com.br"
  );
}

function brDate(d: Date): string {
  return d.toLocaleDateString("pt-BR", { timeZone: "UTC" });
}

function looksLikeEmail(value: string): boolean {
  const v = value.trim();
  if (!v || v.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
}

async function findPaymentConfirmedSent(invoiceId: string): Promise<boolean> {
  const existing = await prisma.commercialFlowEvent.findFirst({
    where: {
      type: "billing.payment_confirmed_sent",
      invoiceId,
    },
    select: { id: true },
  });
  return Boolean(existing);
}

async function claimPaymentConfirmedSent(input: {
  tenantId: string;
  space: string;
  invoiceId: string;
}): Promise<boolean> {
  if (await findPaymentConfirmedSent(input.invoiceId)) {
    return false;
  }
  await prisma.commercialFlowEvent.create({
    data: {
      tenantId: input.tenantId,
      space: input.space,
      type: "billing.payment_confirmed_sent",
      message: "Recibo de pagamento claimado (fatura liquidada).",
      invoiceId: input.invoiceId,
      metadata: { invoiceId: input.invoiceId },
    },
  });
  return true;
}

/**
 * Dispara o recibo uma vez por fatura liquidada. Nunca lança.
 */
export async function notifyPaymentConfirmedAfterSettlement(
  inv: PaymentConfirmedSettlementContext,
  paidAt: Date,
): Promise<void> {
  try {
    const space: SpaceId = isSpaceId(inv.space) ? inv.space : "marketing";

    const invoice = await prisma.invoice.findFirst({
      where: {
        id: inv.id,
        tenantId: inv.tenantId,
        space,
        deletedAt: null,
        status: "PAID",
      },
      select: {
        id: true,
        tenantId: true,
        space: true,
        clientId: true,
        description: true,
        amount: true,
        dueDate: true,
        client: { select: { companyName: true, email: true } },
      },
    });
    if (!invoice) return;

    let email: string | undefined;
    if (invoice.clientId) {
      const primary = await resolveClientPrimaryEmail({
        tenantId: invoice.tenantId,
        space: invoice.space,
        clientId: invoice.clientId,
        purpose: "FINANCE",
      });
      email = primary.email?.trim() || undefined;
    } else {
      email = invoice.client?.email?.trim() || undefined;
    }
    if (!email || !looksLikeEmail(email)) {
      return;
    }

    const claimed = await claimPaymentConfirmedSent({
      tenantId: invoice.tenantId,
      space: invoice.space,
      invoiceId: invoice.id,
    });
    if (!claimed) return;

    const brandName = getSpace(space).name;
    const [spaceLogo, clientLogo] = await Promise.all([
      getSpaceLogo(space),
      invoice.clientId
        ? getClientLogoForEmbedding(invoice.clientId)
        : Promise.resolve(null),
    ]);
    const spaceLogoUrl = spaceLogo
      ? `${baseUrl()}/api/marca/${space}/logo`
      : null;
    const clientLogoUrl = clientLogo
      ? `${baseUrl()}/api/public/clientes/${invoice.clientId}/logo`
      : null;

    const receipt: PaymentConfirmedEmailParams = {
      brandName,
      spaceLogoUrl,
      clientName: invoice.client?.companyName ?? null,
      clientLogoUrl,
      description: invoice.description,
      amount: Number(invoice.amount),
      dueDate: brDate(invoice.dueDate),
      paymentDate: brDate(paidAt),
    };

    const rendered = await renderPaymentConfirmedForDispatch({
      tenantId: invoice.tenantId,
      space: invoice.space,
      receipt,
    });

    const outcome = await sendAutomaticEmail({
      eventKey: "billing.payment_confirmed",
      tenantId: invoice.tenantId,
      space: invoice.space,
      idempotencyKey: `billing.payment_confirmed:${invoice.id}`,
      eventOccurredAt: paidAt,
      clientId: invoice.clientId,
      to: email,
      subject: rendered.subject,
      html: rendered.html,
      revalidatePaidInvoiceId: invoice.id,
      recipientHint: invoice.clientId
        ? {
            kind: "client_email",
            clientId: invoice.clientId,
            financePreferred: true,
          }
        : { kind: "fixed", to: email },
    });

    if (outcome.kind === "FAILED") {
      void logWarn({
        scope: "cobranca",
        action: "payment-confirmed-email",
        message: "Falha SMTP no billing.payment_confirmed — baixa preservada.",
        tenantId: invoice.tenantId,
        space: invoice.space,
        metadata: { invoiceId: invoice.id },
      });
    }
  } catch (err) {
    void logWarn({
      scope: "cobranca",
      action: "payment-confirmed-email",
      message: "Exceção no billing.payment_confirmed — baixa preservada.",
      tenantId: inv.tenantId,
      space: inv.space,
      error: err instanceof Error ? err : undefined,
      metadata: { invoiceId: inv.id },
    });
  }
}

/** Export para testes unitários do renderer. */
export { paymentConfirmedEmail };
