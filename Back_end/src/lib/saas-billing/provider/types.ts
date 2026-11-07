/**
 * Contrato do provedor de cobrança SaaS (Feature-015.3).
 *
 * Neutro quanto ao provedor real (D3 segue aberta). Neste ciclo só existe a
 * implementação falsa, local e determinística: nenhuma chamada HTTP, nenhuma
 * credencial, nenhum débito. Garantias exigidas de qualquer adaptador:
 *
 * - a assinatura do webhook é verificada ANTES de interpretar o corpo;
 * - o corpo nunca é fonte de verdade: o estado vem de `getCharge`;
 * - `idempotencyKey` torna `createCharge`/`cancelCharge` repetíveis;
 * - nada de segredo ou payload cru em erro, log ou retorno.
 */

export type ProviderPaymentStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "cancelled"
  | "expired"
  | "refunded"
  | "partially_refunded"
  | "charged_back"
  | "unknown";

/** Estado de uma cobrança segundo o provedor. Valores em centavos de BRL. */
export interface ProviderCharge {
  externalId: string;
  status: ProviderPaymentStatus;
  amountCents: number;
  currency: string;
  refundedCents: number;
}

export interface CreateProviderChargeInput {
  /** Cobrança SaaS de origem. Só identifica; o provedor não decide valor. */
  chargeId: string;
  amountCents: number;
  currency: "BRL";
  description: string;
  idempotencyKey: string;
  expiresAt: Date;
}

export interface VerifiedWebhook {
  eventId: string;
  externalId: string;
  eventType: string;
  /** Instante assinado pelo provedor (não o do corpo). */
  eventTimestamp: Date;
  /** sha256 do corpo cru; o corpo em si não é guardado. */
  payloadDigest: string;
}

export type WebhookRejection =
  | "not_configured"
  | "missing_signature"
  | "malformed_signature"
  | "invalid_signature"
  | "stale"
  | "malformed_body";

export type WebhookVerification =
  | { ok: true; event: VerifiedWebhook }
  | { ok: false; reason: WebhookRejection };

export interface WebhookInput {
  rawBody: string;
  headers: Readonly<Record<string, string | undefined>>;
  now: Date;
}

export interface SaasBillingProvider {
  readonly key: string;
  createCharge(input: CreateProviderChargeInput): Promise<ProviderCharge>;
  getCharge(externalId: string): Promise<ProviderCharge>;
  cancelCharge(
    externalId: string,
    idempotencyKey: string,
  ): Promise<ProviderCharge>;
  verifyWebhook(input: WebhookInput): WebhookVerification;
}
