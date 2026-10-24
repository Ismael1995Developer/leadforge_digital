/**
 * Preview seguro de `billing.payment_confirmed` — fixture fictícia, sem SMTP.
 */

import {
  paymentConfirmedEmail,
  type PaymentConfirmedEmailParams,
} from "@backend/lib/cobranca/payment-confirmed-renderer";
import { formatChargeAmount } from "@backend/lib/cobranca/emails";

export function previewPaymentConfirmedFixture(): PaymentConfirmedEmailParams {
  return {
    brandName: "LeadForge Digital",
    spaceLogoUrl: null,
    clientName: "Cliente Exemplo",
    clientLogoUrl: null,
    description: "Mensalidade #456",
    amount: 890.0,
    dueDate: "10/10/2026",
    paymentDate: "09/10/2026",
  };
}

export interface BillingPaymentConfirmedPreview {
  eventKey: "billing.payment_confirmed";
  subject: string;
  html: string;
}

export function buildBillingPaymentConfirmedPreview(
  brandName?: string,
): BillingPaymentConfirmedPreview {
  const fixture = previewPaymentConfirmedFixture();
  if (brandName) fixture.brandName = brandName;
  const { subject, html } = paymentConfirmedEmail(fixture);
  return {
    eventKey: "billing.payment_confirmed",
    subject,
    html,
  };
}

export function buildBillingPaymentConfirmedVariableValues(
  params: PaymentConfirmedEmailParams,
): Record<string, string> {
  return {
    "client.companyName": params.clientName ?? "",
    "billing.description": params.description,
    "billing.amount": formatChargeAmount(params.amount),
    "billing.dueDate": params.dueDate,
    "payment.date": params.paymentDate,
    "brand.name": params.brandName,
  };
}
