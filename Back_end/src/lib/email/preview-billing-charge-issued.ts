/**
 * Preview seguro de `billing.charge_issued` — mesmos `chargeEmail` do envio
 * real, com fixture fictícia (sem Invoice/Client do banco, sem token real, sem SMTP).
 */

import {
  chargeEmail,
  formatChargeAmount,
  type ChargeEmailParams,
} from "@backend/lib/cobranca/emails";

/** Dados fictícios — nunca PII real nem token de pagamento. */
export function previewBillingChargeIssuedFixture(): ChargeEmailParams {
  return {
    brandName: "LeadForge Digital",
    spaceLogoUrl: null,
    clientName: "Cliente Exemplo",
    clientLogoUrl: null,
    // Texto de referência (Invoice.description) — não há número de fatura no schema.
    description: "Cobrança #123",
    amount: 1234.56,
    dueDate: "15/10/2026",
    link: "https://leadforgedigital.com.br/cobranca/preview-ficticio",
  };
}

export interface BillingChargeIssuedPreview {
  eventKey: "billing.charge_issued";
  subject: string;
  html: string;
  /** Link fictício do CTA — sem shareToken real. */
  link: string;
}

/**
 * Monta assunto + HTML com o CODE_RENDERER de produção e fixture fictícia.
 */
export function buildBillingChargeIssuedPreview(
  brandName?: string,
): BillingChargeIssuedPreview {
  const fixture = previewBillingChargeIssuedFixture();
  if (brandName) fixture.brandName = brandName;
  const { subject, html } = chargeEmail(fixture);
  return {
    eventKey: "billing.charge_issued",
    subject,
    html,
    link: fixture.link,
  };
}

/** Valores tipados da allowlist — mesmos nomes usados no override. */
export function buildBillingChargeIssuedVariableValues(
  params: ChargeEmailParams,
): Record<string, string> {
  return {
    "client.companyName": params.clientName ?? "",
    "billing.description": params.description,
    "billing.amount": formatChargeAmount(params.amount),
    "billing.dueDate": params.dueDate,
    "billing.link": params.link,
    "brand.name": params.brandName,
  };
}
