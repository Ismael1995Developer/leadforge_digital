/**
 * Tipos do gateway de pagamento (provider-agnóstico). A implementação atual é
 * Mercado Pago (mercadopago.ts), mas o contrato aqui não depende dele — dá pra
 * plugar outro provedor no futuro sem tocar nas rotas/UI.
 */

/** Status normalizado (independente do provedor). */
export type PaymentStatus =
  | "pending"
  | "approved"
  | "authorized"
  | "in_process"
  | "in_mediation"
  | "rejected"
  | "cancelled"
  | "refunded"
  | "charged_back";

/** Entrada pra criar um pagamento (o que o Payment Brick envia + contexto nosso). */
export interface CreatePaymentInput {
  /** Valor em reais (ex.: 10.0). */
  amount: number;
  description: string;
  /** Token do cartão gerado no navegador (Payment Brick). Ausente em Pix. */
  token?: string;
  /** Ex.: "visa", "master", "pix". */
  paymentMethodId: string;
  /** Tipo do meio de pagamento: "credit_card" | "debit_card" | "bank_transfer" | "ticket". A API Orders do MP exige esse campo (não infere pelo id). */
  paymentType: string;
  /** Parcelas (cartão). Default 1. */
  installments?: number;
  /** E-mail do pagador (obrigatório no MP). */
  payerEmail: string;
  /** Tipo/número do documento do pagador (Payment Brick envia). */
  payerDocType?: string;
  payerDocNumber?: string;
  /** Nome/sobrenome do pagador. OBRIGATÓRIOS pro boleto na API Orders (o
   *  Payment Brick coleta no formulário do boleto). */
  payerFirstName?: string;
  payerLastName?: string;
  /** Endereço do pagador. OBRIGATÓRIO pro boleto na API Orders (o Payment
   *  Brick resolve a partir do CEP). `state` = UF (o Brick chama de
   *  `federal_unit`; o gateway faz o mapeamento). */
  payerAddress?: {
    zipCode?: string;
    streetName?: string;
    streetNumber?: string;
    neighborhood?: string;
    city?: string;
    state?: string;
  };
  /** id do emissor do cartão (Payment Brick pode enviar). */
  issuerId?: string;
  /** Device fingerprint do MP (window.MP_DEVICE_SESSION_ID). Vai como header
   *  X-Meli-Session-Id — requisito da Qualidade da integração, melhora aprovação. */
  deviceId?: string;
  /** Telefone do pagador (ex.: WhatsApp já cadastrado). Qualquer formato — o
   *  gateway extrai DDD+número. */
  payerPhone?: string;
  /** Referência da feature que originou (ex.: "curso:123"). */
  reference?: string;
  /** Espaço de origem (marketing/solar/particular…). */
  space?: string;
  /** Metadados livres pra guardar junto do Payment. */
  metadata?: Record<string, unknown>;
  /** Contexto financeiro resolvido no servidor. Nunca vem do checkout público
   *  quando o pagamento está vinculado a uma Invoice. */
  tenantId?: string;
  currency?: string;
  /** Chave estável da tentativa de negócio. O gateway só gera uma chave
   *  aleatória para checkouts legados que não fornecem este campo. */
  idempotencyKey?: string;
}

/** Resultado normalizado de um pagamento. */
export interface PaymentResult {
  /** id do pagamento NO PROVEDOR (Mercado Pago). */
  externalId: string;
  status: PaymentStatus;
  statusDetail?: string;
  /** Método efetivo (pix | credit_card | debit_card | boleto | account_money). */
  method?: string;
  /** Valores e vínculo devolvidos pela reconsulta autenticada ao provedor. */
  amount?: number;
  paidAmount?: number;
  currency?: string;
  reference?: string;
  /** Dados do Pix quando aplicável (QR code + copia-e-cola). */
  pix?: {
    qrCode?: string; // copia-e-cola
    qrCodeBase64?: string; // imagem base64 do QR
    ticketUrl?: string;
  };
  /** Link do boleto (PDF) quando aplicável. Independente de `pix` — boleto
   *  nunca tem `qr_code`, então não pode depender dele pra aparecer. */
  boleto?: {
    ticketUrl: string;
  };
  /**
   * Desafio 3DS pendente (cartão). Quando presente, o checkout deve abrir a
   * `url` num iframe e aguardar a conclusão antes de saber o status final —
   * ver ThreeDsChallenge.tsx.
   */
  threeDs?: { url: string };
  /** Resposta bruta do provedor (auditoria). */
  raw?: unknown;
}

/** Contrato do gateway. */
export interface PaymentGateway {
  createPayment(input: CreatePaymentInput): Promise<PaymentResult>;
  getPayment(externalId: string): Promise<PaymentResult>;
  /** Cancela um pagamento AINDA NÃO capturado (Pix/boleto pending — não serve
   *  pra estornar um pagamento já aprovado, isso é reembolso, operação
   *  diferente). */
  cancelPayment(externalId: string): Promise<PaymentResult>;
}

/**
 * Pagamentos do gateway ainda SEM desfecho (podem virar `approved`). Quem
 * decide cancelar/estornar uma fatura precisa tratá-los como "dinheiro a
 * caminho" — olhar só `pending` deixa passar `in_process`/`authorized`.
 */
export const IN_FLIGHT_PAYMENT_STATUSES: readonly PaymentStatus[] = [
  "pending",
  "in_process",
  "authorized",
  "in_mediation",
];
