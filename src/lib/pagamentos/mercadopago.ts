/**
 * Implementação Mercado Pago do gateway (Checkout Transparente / Payment API).
 * SDK oficial v2 (`mercadopago`). Só backend (usa o access token secreto).
 *
 * O Payment Brick tokeniza o cartão no navegador; aqui criamos o pagamento de
 * fato via API. Pix/boleto não têm token — o MP devolve o QR/linha digitável.
 */

import crypto from "node:crypto";
import { MercadoPagoConfig, Payment } from "mercadopago";
import { mpAccessToken } from "./config";
import type {
  CreatePaymentInput,
  PaymentGateway,
  PaymentResult,
  PaymentStatus,
} from "./types";

function client(): MercadoPagoConfig {
  const accessToken = mpAccessToken();
  if (!accessToken) {
    throw new Error("MERCADOPAGO_ACCESS_TOKEN não configurado.");
  }
  return new MercadoPagoConfig({ accessToken });
}

/** payment_type_id do MP → método normalizado nosso. */
function normalizeMethod(paymentTypeId?: string): string | undefined {
  switch (paymentTypeId) {
    case "credit_card":
      return "credit_card";
    case "debit_card":
      return "debit_card";
    case "bank_transfer":
    case "digital_currency":
      return "pix";
    case "ticket":
      return "boleto";
    case "account_money":
      return "account_money";
    default:
      return paymentTypeId ?? undefined;
  }
}

// MP e nosso PaymentStatus usam as mesmas strings; esta função só garante o
// tipo (qualquer valor inesperado cai em "pending" pra não quebrar).
const KNOWN_STATUSES: PaymentStatus[] = [
  "pending",
  "approved",
  "authorized",
  "in_process",
  "in_mediation",
  "rejected",
  "cancelled",
  "refunded",
  "charged_back",
];
function normalizeStatus(status?: string): PaymentStatus {
  return KNOWN_STATUSES.includes(status as PaymentStatus)
    ? (status as PaymentStatus)
    : "pending";
}

interface MpPaymentResponse {
  id?: number | string;
  status?: string;
  status_detail?: string;
  payment_type_id?: string;
  point_of_interaction?: {
    transaction_data?: {
      qr_code?: string;
      qr_code_base64?: string;
      ticket_url?: string;
    };
  };
}

function toResult(res: MpPaymentResponse): PaymentResult {
  const pixData = res.point_of_interaction?.transaction_data;
  return {
    externalId: String(res.id ?? ""),
    status: normalizeStatus(res.status),
    statusDetail: res.status_detail,
    method: normalizeMethod(res.payment_type_id),
    pix: pixData?.qr_code
      ? {
          qrCode: pixData.qr_code,
          qrCodeBase64: pixData.qr_code_base64,
          ticketUrl: pixData.ticket_url,
        }
      : undefined,
    raw: res,
  };
}

export const mercadoPagoGateway: PaymentGateway = {
  async createPayment(input: CreatePaymentInput): Promise<PaymentResult> {
    const payment = new Payment(client());

    const body: Record<string, unknown> = {
      transaction_amount: Number(input.amount),
      description: input.description,
      payment_method_id: input.paymentMethodId,
      installments: input.installments ?? 1,
      payer: {
        email: input.payerEmail,
        ...(input.payerDocType && input.payerDocNumber
          ? {
              identification: {
                type: input.payerDocType,
                number: input.payerDocNumber,
              },
            }
          : {}),
      },
    };
    if (input.token) body.token = input.token;
    if (input.issuerId) body.issuer_id = input.issuerId;

    const res = (await payment.create({
      body,
      // Idempotência: evita cobrança duplicada em retry de rede.
      requestOptions: { idempotencyKey: crypto.randomUUID() },
    })) as MpPaymentResponse;

    return toResult(res);
  },

  async getPayment(externalId: string): Promise<PaymentResult> {
    const payment = new Payment(client());
    const res = (await payment.get({ id: externalId })) as MpPaymentResponse;
    return toResult(res);
  },
};

/**
 * Valida a assinatura do webhook do Mercado Pago (header `x-signature`).
 * Formato: `ts=<timestamp>,v1=<hmac>`. O manifesto assinado é
 * `id:<dataId>;request-id:<xRequestId>;ts:<ts>;` com HMAC-SHA256(secret).
 * Retorna true se o segredo não estiver configurado (validação desligada) OU
 * se a assinatura bater. Nunca lança.
 */
export function verifyMercadoPagoWebhook(params: {
  secret: string;
  xSignature: string | null;
  xRequestId: string | null;
  dataId: string | null;
}): boolean {
  const { secret, xSignature, xRequestId, dataId } = params;
  if (!secret) return true; // validação opcional desligada
  if (!xSignature || !dataId) return false;

  const parts = Object.fromEntries(
    xSignature.split(",").map((kv) => {
      const [k, v] = kv.split("=");
      return [k?.trim(), v?.trim()];
    }),
  );
  const ts = parts["ts"];
  const v1 = parts["v1"];
  if (!ts || !v1) return false;

  const manifest = `id:${dataId};request-id:${xRequestId ?? ""};ts:${ts};`;
  const expected = crypto
    .createHmac("sha256", secret)
    .update(manifest)
    .digest("hex");

  try {
    return crypto.timingSafeEqual(
      Buffer.from(expected, "hex"),
      Buffer.from(v1, "hex"),
    );
  } catch {
    return false;
  }
}
