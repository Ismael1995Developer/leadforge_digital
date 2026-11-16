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
  /** Link para o titular autorizar a cobrança no provedor (só na criação). */
  checkoutUrl?: string;
  /** Identificador da assinatura no provedor, para as cobranças seguintes. */
  subscriptionRef?: string;
  /** Pagamento aprovado no provedor (necessário para estornar). */
  paymentRef?: string;
  /** Pix gerado (Feature-033.A3): o que o titular precisa para pagar. */
  pix?: {
    qrCode: string;
    qrCodeBase64: string | null;
  };
  /** Validade do Pix ou do link do débito (Feature-033.A3). */
  expiresAt?: Date | null;
}

export interface CreateProviderChargeInput {
  /** Cobrança SaaS de origem. Só identifica; o provedor não decide valor. */
  chargeId: string;
  amountCents: number;
  currency: "BRL";
  description: string;
  idempotencyKey: string;
  expiresAt: Date;
  /**
   * Forma de pagamento (Feature-033.A3). Ausente = cartão recorrente (o
   * comportamento anterior). `pix` e `debit_card` usam `oneOff`.
   */
  method?: "credit_card" | "debit_card" | "pix";
  /** Relógio do chamador (testes e validade do Pix). Ausente = agora. */
  now?: Date;
  /** Cobrança avulsa (Pix e débito): dados que só vão ao provedor. */
  oneOff?: {
    /** Referência própria da tentativa; volta no evento do provedor. */
    reference: string;
    payerEmail: string;
    /** Para onde o titular volta depois de pagar (débito). */
    backUrl: string;
  };
  /** Recorrência (Feature-022.4): ignorados pelo provedor falso. */
  recurring?: {
    /** Assinatura já criada no provedor; ausente = criar agora. */
    subscriptionRef: string | null;
    /** Ordem do período (1 = primeira cobrança). */
    periodOrdinal: number;
    cycle: "monthly" | "yearly";
    /** E-mail do titular (só vai ao provedor; nunca para log). */
    payerEmail: string;
    /** Identificador da assinatura SaaS, para conciliar do lado do provedor. */
    externalReference: string;
    /** Para onde o titular volta depois de autorizar. */
    backUrl: string;
  };
}

export interface ResolveHooks {
  /** Preapproval (id no provedor) da assinatura cujo id é `reference`. */
  preapprovalForReference?(reference: string): Promise<string | null>;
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
  /** Provedor com cobrança recorrente própria (assinatura): recebe `recurring`. */
  readonly recurring?: boolean;
  createCharge(input: CreateProviderChargeInput): Promise<ProviderCharge>;
  /**
   * `expected` (Feature-033.A3): valor da tentativa local, usado quando o
   * provedor ainda não tem pagamento para devolver (ex.: débito pendente).
   */
  getCharge(
    externalId: string,
    expected?: { amountCents: number },
  ): Promise<ProviderCharge>;
  cancelCharge(
    externalId: string,
    idempotencyKey: string,
    expected?: { amountCents: number },
  ): Promise<ProviderCharge>;
  verifyWebhook(input: WebhookInput): WebhookVerification;
  /**
   * Opcional. Traduz um evento verificado no identificador da cobrança local
   * (`SaasPaymentAttempt.externalId`) por releitura no provedor. Termina em
   * `:*` quando o evento vale para a assinatura toda (usa a tentativa mais
   * nova). `null` = o evento não diz respeito a cobrança.
   *
   * `hooks.preapprovalForReference` (Bug-030): o pagamento de uma assinatura
   * recorrente volta com `external_reference` = id da `SaasSubscription`, sem
   * a nossa referência avulsa. Quem tem banco informa a preapproval dessa
   * assinatura, e o evento (pagamento, estorno, contestação) cai nela.
   */
  resolveAttemptExternalId?(
    event: VerifiedWebhook,
    hooks?: ResolveHooks,
  ): Promise<string | null>;
  /** Opcional. Estorno total ou parcial de um pagamento aprovado. */
  refund?(input: {
    externalId: string;
    amountCents: number;
    idempotencyKey: string;
  }): Promise<ProviderCharge>;
  /** Opcional. Link para o titular retomar a autorização ainda pendente. */
  resumeCheckoutUrl?(subscriptionRef: string): Promise<string | undefined>;
  /** Opcional. Cancela a assinatura recorrente no provedor (idempotente). */
  cancelSubscription?(subscriptionRef: string): Promise<void>;
}
