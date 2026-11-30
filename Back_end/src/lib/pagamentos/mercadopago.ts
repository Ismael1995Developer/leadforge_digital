/**
 * Implementação Mercado Pago do gateway (Checkout Transparente / API Orders).
 * SDK oficial v3 (`mercadopago`). Só backend (usa o access token secreto).
 *
 * A aplicação do usuário está provisionada para a **API Orders**
 * (`/v1/orders`), não a API clássica de Pagamentos (`/v1/payments`) — esta
 * última responde 401 "Unauthorized use of live credentials" mesmo com
 * credencial de teste válida (confirmado via diagnóstico direto na API).
 * O Payment Brick tokeniza o cartão no navegador; aqui criamos o "pedido" de
 * fato via API. Pix não tem token — o MP devolve o QR/copia-e-cola dentro de
 * `transactions.payments[0].payment_method`.
 */

import crypto from "node:crypto";
import { MercadoPagoConfig, Order } from "mercadopago";
import { mpAccessToken, mpStatementDescriptor } from "./config";
import { toUf } from "./uf";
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

/** Nosso `paymentType` (credit_card/debit_card/bank_transfer/ticket) → método normalizado. */
function normalizeMethod(paymentType?: string): string | undefined {
  switch (paymentType) {
    case "credit_card":
      return "credit_card";
    case "debit_card":
      return "debit_card";
    case "bank_transfer":
      return "pix";
    case "ticket":
      return "boleto";
    default:
      return paymentType ?? undefined;
  }
}

// Status de order da API Orders → nosso PaymentStatus normalizado.
// ⚠️ GOTCHA: o MP manda "canceled" (inglês americano, 1 L) — confirmado
// direto na API depois de cancelar uma order de verdade. A chave errada
// ("cancelled", 2 L's) nunca batia e caía no fallback "pending" (bug real:
// cancelar um Pix pendente voltava status "pending" em vez de "cancelled").
const STATUS_MAP: Record<string, PaymentStatus> = {
  processed: "approved",
  action_required: "pending",
  created: "pending",
  expired: "cancelled",
  canceled: "cancelled",
};
function normalizeStatus(
  status?: string,
  statusDetail?: string,
): PaymentStatus {
  if (statusDetail === "rejected" || statusDetail?.startsWith("cc_rejected"))
    return "rejected";
  if (statusDetail === "accredited") return "approved";
  if (status && STATUS_MAP[status]) return STATUS_MAP[status];
  return "pending";
}

interface MpOrderPaymentMethod {
  type?: string;
  qr_code?: string;
  qr_code_base64?: string;
  ticket_url?: string;
  transaction_security?: { url?: string };
}
interface MpOrderPayment {
  status?: string;
  status_detail?: string;
  payment_method?: MpOrderPaymentMethod;
}
interface MpOrderResponse {
  id?: string;
  status?: string;
  status_detail?: string;
  external_reference?: string;
  total_amount?: string;
  total_paid_amount?: string;
  currency?: string;
  transactions?: { payments?: MpOrderPayment[] };
}

function monetaryValue(value?: string): number | undefined {
  if (value == null || value.trim() === "") return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function toResult(res: MpOrderResponse, paymentType?: string): PaymentResult {
  const firstPayment = res.transactions?.payments?.[0];
  const pm = firstPayment?.payment_method;
  // Status/detail do pagamento individual é mais preciso que o da order.
  const status = firstPayment?.status ?? res.status;
  const statusDetail = firstPayment?.status_detail ?? res.status_detail;
  return {
    externalId: String(res.id ?? ""),
    status: normalizeStatus(status, statusDetail),
    statusDetail,
    method: normalizeMethod(paymentType),
    amount: monetaryValue(res.total_amount),
    paidAmount: monetaryValue(res.total_paid_amount),
    currency: res.currency,
    reference: res.external_reference,
    pix: pm?.qr_code
      ? {
          qrCode: pm.qr_code,
          qrCodeBase64: pm.qr_code_base64,
          ticketUrl: pm.ticket_url,
        }
      : undefined,
    // Boleto nunca tem qr_code — não pode ficar dentro do `pix` (senão o link
    // do boleto nunca chega ao front-end, já que a condição acima nunca bate).
    boleto:
      paymentType === "ticket" && pm?.ticket_url
        ? { ticketUrl: pm.ticket_url }
        : undefined,
    threeDs:
      statusDetail === "pending_challenge" && pm?.transaction_security?.url
        ? { url: pm.transaction_security.url }
        : undefined,
    raw: res,
  };
}

/**
 * Vencimento do boleto = 1 DIA ÚTIL. A API Orders só aceita `expiration_time`
 * como duração ISO-8601 (`P{n}D`) — não uma data absoluta — e interpreta como
 * "fim do dia, n dias a partir de agora" no fuso da conta (BRT). Pra cair no
 * próximo dia útil, `n` pula sábado/domingo (ex.: gerado na sexta → P3D = seg).
 * Feriados nacionais NÃO são considerados (só fim de semana) — aproximação
 * suficiente; refinar com calendário de feriados se necessário.
 */
function boletoExpirationTime(now: Date = new Date()): string {
  const DAY = 24 * 60 * 60 * 1000;
  // "Hoje" no fuso BRT (UTC-3) pra calcular o dia da semana certo no servidor.
  const brtMs = now.getTime() - 3 * 60 * 60 * 1000;
  let n = 1;
  // Primeiro dia útil a partir de amanhã (0=domingo, 6=sábado).
  while ([0, 6].includes(new Date(brtMs + n * DAY).getUTCDay())) n++;
  return `P${n}D`;
}

// Valida o dígito verificador de CPF (11 dígitos).
function isValidCpf(digits: string): boolean {
  if (digits.length !== 11 || /^(\d)\1{10}$/.test(digits)) return false;
  const dv = (len: number) => {
    let sum = 0;
    for (let i = 0; i < len; i++) sum += Number(digits[i]) * (len + 1 - i);
    const r = (sum * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dv(9) === Number(digits[9]) && dv(10) === Number(digits[10]);
}

// Valida o dígito verificador de CNPJ (14 dígitos).
function isValidCnpj(digits: string): boolean {
  if (digits.length !== 14 || /^(\d)\1{13}$/.test(digits)) return false;
  const dv = (len: number) => {
    const weights =
      len === 12
        ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
        : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    let sum = 0;
    for (let i = 0; i < len; i++) sum += Number(digits[i]) * weights[i];
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return dv(12) === Number(digits[12]) && dv(13) === Number(digits[13]);
}

/**
 * Normaliza a identificação do pagador. Deriva o tipo pelo TAMANHO (11=CPF,
 * 14=CNPJ) em vez de confiar no `payerDocType` declarado — assim um CPF válido
 * gravado como "CNPJ" (ou vice-versa) ainda vai correto. Retorna `null` quando
 * o documento é inválido/incompleto.
 *
 * ⚠️ PORQUÊ (bug real de produção): a Orders API do MP recusa o pagamento com
 * `processing_error` (order `failed`) quando o documento do pagador é inválido
 * — reproduzido byte a byte no sandbox (CNPJ com DV errado → processing_error;
 * CNPJ válido → 201 + QR). O cadastro de cliente salva `cpfCnpj` como texto
 * livre (sem validar DV), então um CNPJ digitado errado quebrava o Pix da
 * cobrança. O Pix NÃO precisa de documento (funciona sem), então omitir um
 * documento ruim é o certo — não bloqueia o pagamento por um dado sujo.
 */
export function normalizedIdentification(
  type?: string,
  number?: string,
): { type: string; number: string } | null {
  const digits = (number ?? "").replace(/\D/g, "");
  if (digits.length === 11 && isValidCpf(digits))
    return { type: "CPF", number: digits };
  if (digits.length === 14 && isValidCnpj(digits))
    return { type: "CNPJ", number: digits };
  return null;
}

/**
 * Extrai DDD + número de um telefone BR em qualquer formato (com/sem máscara,
 * com/sem +55). Retorna `undefined` quando não dá pra extrair um DDD+número
 * plausível (evita mandar lixo pro campo `payer.phone` do MP).
 */
export function parsePhone(
  raw?: string,
): { area_code: string; number: string } | undefined {
  let d = (raw ?? "").replace(/\D/g, "");
  if (d.length > 11 && d.startsWith("55")) d = d.slice(2);
  if (d.length !== 10 && d.length !== 11) return undefined;
  return { area_code: d.slice(0, 2), number: d.slice(2) };
}

// external_reference da Orders API só aceita [A-Za-z0-9_-]. Reaproveita a
// `reference` da feature de origem (ex.: projectId do Ultratech) quando dá —
// isso permite recuperar essa referência de volta em qualquer order.get(),
// sem precisar de banco (é como o Ultratech, sem Prisma, sabe a qual projeto
// um webhook pertence). Cai pra um id opaco quando não há referência.
// Máximo de 64 caracteres na Orders API (Bug-007): `sitepkgcheckout:` + dois
// cuid dá 65. O corte é no começo, porque os ids ficam no fim. A baixa da
// fatura compara com esta mesma função, então o envio e a conferência batem.
const MP_EXTERNAL_REFERENCE_MAX = 64;

export function mercadoPagoExternalReference(
  reference?: string,
): string | null {
  const sanitized = reference?.replace(/[^A-Za-z0-9_-]/g, "");
  return sanitized ? sanitized.slice(-MP_EXTERNAL_REFERENCE_MAX) : null;
}

/**
 * `description` da order: a Orders API aceita no máximo 150 caracteres (a
 * rota de criação aceita até 255 e a descrição da fatura não tem limite). Sem
 * corte, uma descrição longa faz o MP recusar a order inteira.
 */
export function mercadoPagoOrderDescription(description?: string): string {
  return (description?.trim() || "Pagamento").slice(0, 150);
}

/**
 * `items[].external_code` (o antigo `items[].id` da API de Pagamentos): código
 * do item no nosso sistema, item "Código do item" da Qualidade da integração.
 * Reaproveita a referência normalizada (ex.: `invoice:abc` → `invoiceabc`).
 * A Orders API recusa a order inteira acima de 30 caracteres (Bug-007):
 * `invoice:<cuid>` dá 32, então, quando não cabe, fica só o id depois do
 * último `:` (a fatura), e o que ainda passar é cortado.
 */
const MP_ITEM_EXTERNAL_CODE_MAX = 30;

export function mercadoPagoItemExternalCode(reference?: string): string {
  const full = mercadoPagoExternalReference(reference);
  if (!full) return "servico";
  if (full.length <= MP_ITEM_EXTERNAL_CODE_MAX) return full;
  const id = mercadoPagoExternalReference(reference?.split(":").pop()) ?? full;
  return id.slice(0, MP_ITEM_EXTERNAL_CODE_MAX);
}

function orderExternalReference(reference?: string): string {
  return (
    mercadoPagoExternalReference(reference) ||
    crypto.randomUUID().replace(/-/g, "")
  );
}

export function mercadoPagoIdempotencyKey(
  input: Pick<CreatePaymentInput, "idempotencyKey">,
): string {
  return input.idempotencyKey ?? crypto.randomUUID();
}

/**
 * Endereço no formato da Orders API. `state` sai só como sigla: o nome
 * por extenso estoura o limite de 2 caracteres e a order inteira volta 400.
 */
export function mercadoPagoAddress(
  addr: NonNullable<CreatePaymentInput["payerAddress"]>,
): {
  zip_code?: string;
  street_name?: string;
  street_number?: string;
  neighborhood?: string;
  city?: string;
  state?: string;
} {
  const state = toUf(addr.state);
  return {
    zip_code: addr.zipCode,
    street_name: addr.streetName,
    street_number: addr.streetNumber,
    neighborhood: addr.neighborhood,
    city: addr.city,
    ...(state ? { state } : {}),
  };
}

export const mercadoPagoGateway: PaymentGateway = {
  async createPayment(input: CreatePaymentInput): Promise<PaymentResult> {
    const order = new Order(client());
    const amount = input.amount.toFixed(2);
    const isCard =
      input.paymentType === "credit_card" || input.paymentType === "debit_card";
    const isBoleto = input.paymentType === "ticket";

    const addr = input.payerAddress;
    // Só anexa a identificação quando o documento é VÁLIDO (DV correto) — um
    // documento inválido faz a Orders API recusar com `processing_error`
    // (ver normalizedIdentification). Pix funciona sem documento.
    const identification = normalizedIdentification(
      input.payerDocType,
      input.payerDocNumber,
    );
    const phone = parsePhone(input.payerPhone);

    const body = {
      type: "online",
      processing_mode: "automatic",
      total_amount: amount,
      currency: input.currency ?? "BRL",
      external_reference: orderExternalReference(input.reference),
      payer: {
        email: input.payerEmail,
        ...(identification ? { identification } : {}),
        // Nome do pagador: melhora a validação antifraude e reduz recusas
        // (recomendação da "Qualidade da integração" do MP). Boleto EXIGE (400
        // "missing properties" sem). Enviado sempre que conhecido, todos os
        // métodos. O Brick coleta no form; no Pix vem do cliente da cobrança.
        ...(input.payerFirstName ? { first_name: input.payerFirstName } : {}),
        ...(input.payerLastName ? { last_name: input.payerLastName } : {}),
        ...(phone ? { phone } : {}),
        // payer.address: OBRIGATÓRIO pro boleto (400 sem ele); nos outros
        // métodos é recomendação da "Qualidade da integração" (seção
        // "Transacional" — CEP/rua/número/cidade/UF do pagador, campos
        // payer.address.*). O boleto coleta o endereço no nosso formulário
        // (seletor de UF + CEP). Pix/cartão usam o endereço já cadastrado.
        // `state` sai sempre como sigla (mercadoPagoAddress).
        ...(addr ? { address: mercadoPagoAddress(addr) } : {}),
      },
      // Descrição do pedido (aparece no painel do MP). Máx. 150 na Orders API.
      description: mercadoPagoOrderDescription(input.description),
      // shipment: campo TOP-LEVEL da Orders API (não é `additional_info` —
      // esse rejeita com 400 "additionalProperties not allowed" na Orders
      // API, confirmado testando direto). Não é envio físico de fato (serviço
      // digital) — reaproveita o MESMO endereço já coletado (hoje só no
      // boleto), só como sinal de localização pro motor antifraude do MP.
      // `mode: "not_specified"` porque não há entrega/frete real.
      ...(addr && (addr.city || addr.zipCode || addr.state)
        ? {
            shipment: {
              mode: "not_specified" as const,
              address: mercadoPagoAddress(addr),
            },
          }
        : {}),
      // items: requisito da "Qualidade da integração" (title/quantity/unit_price
      // /category_id) e insumo pra análise antifraude. Serviço digital → 1
      // unidade, preço unitário = total. `category_id: "services"` é a categoria
      // padrão de serviços do MP.
      items: [
        {
          title: (input.description || "Pagamento").slice(0, 250),
          external_code: mercadoPagoItemExternalCode(input.reference),
          quantity: 1,
          unit_price: amount,
          category_id: "services",
        },
      ],
      config: {
        // statement_descriptor: texto na fatura do cartão do pagador (requisito
        // da Qualidade da integração; ajuda a evitar estornos).
        statement_descriptor: mpStatementDescriptor(),
        // 3DS (cartão): a API rejeita `transaction_security` dentro do
        // payment_method (apesar do tipo do SDK sugerir isso) — confirmado via
        // teste direto na API. O lugar aceito é aqui, `config.online`. MP decide
        // se pede desafio ao banco emissor conforme o risco; liability_shift
        // transfere a responsabilidade de chargeback pra rede do cartão.
        ...(isCard
          ? {
              online: {
                transaction_security: {
                  validation: "on_fraud_risk",
                  liability_shift: "required",
                },
              },
            }
          : {}),
      },
      transactions: {
        payments: [
          {
            amount,
            // Boleto vence em 1 dia útil — só libera o serviço/cobrança quando
            // o pagamento for confirmado (status approved via webhook/polling),
            // não ao gerar (que fica pending/waiting_payment).
            ...(isBoleto ? { expiration_time: boletoExpirationTime() } : {}),
            payment_method: {
              id: input.paymentMethodId,
              type: input.paymentType,
              ...(isCard && input.token ? { token: input.token } : {}),
              ...(isCard ? { installments: input.installments ?? 1 } : {}),
              // statement_descriptor TAMBÉM aqui, no nível do pagamento (além
              // do config.statement_descriptor). O verificador de "Qualidade da
              // integração" ("Descrição - Fatura do cartão") lê este campo — o
              // config-level sozinho, mesmo aceito+armazenado pela API (com
              // "LEADFORGE" de 9 chars, confirmado no bundle deployado), não
              // marcava o requisito como atendido. Só faz sentido no cartão (o
              // texto vai pro extrato do cartão); Pix/boleto não têm fatura.
              ...(isCard
                ? { statement_descriptor: mpStatementDescriptor() }
                : {}),
            },
          },
        ],
      },
    };

    const res = (await order.create({
      body: body as Parameters<typeof order.create>[0]["body"],
      requestOptions: {
        // Idempotência: evita cobrança duplicada em retry de rede.
        idempotencyKey: mercadoPagoIdempotencyKey(input),
        // Device fingerprint (X-Meli-Session-Id) quando o front conseguiu obter —
        // melhora a análise de risco/aprovação do MP.
        ...(input.deviceId ? { meliSessionId: input.deviceId } : {}),
      },
    })) as MpOrderResponse;

    // Pix (QR) e boleto (ticket_url) às vezes não vêm no create síncrono (o MP
    // ainda está gerando a cobrança/o documento). Espera + re-busca antes de
    // devolver ao checkout — sem isso o cliente nunca recebe o QR/link.
    const pending = (r: MpOrderResponse) => {
      const pm = r.transactions?.payments?.[0]?.payment_method;
      if (input.paymentType === "bank_transfer") return !pm?.qr_code;
      if (input.paymentType === "ticket") return !pm?.ticket_url;
      return false;
    };
    if (pending(res) && res.id) {
      for (let attempt = 0; attempt < 5; attempt++) {
        await new Promise((r) => setTimeout(r, 1000));
        const retry = (await order.get({ id: res.id })) as MpOrderResponse;
        if (!pending(retry)) {
          return toResult(retry, input.paymentType);
        }
      }
    }

    return toResult(res, input.paymentType);
  },

  async getPayment(externalId: string): Promise<PaymentResult> {
    const order = new Order(client());
    const res = (await order.get({ id: externalId })) as MpOrderResponse;
    const paymentType = res.transactions?.payments?.[0]?.payment_method?.type;
    return toResult(res, paymentType);
  },

  /**
   * Cancela uma order AINDA NÃO capturada (`POST /v1/orders/{id}/cancel`) —
   * só serve pra Pix/boleto "pending" (aguardando o pagador agir). MP recusa
   * cancelar quando já processado (aprovado); o caller decide o que fazer
   * com o erro (a rota já trata: guarda que só chama isso se local status
   * ainda for "pending").
   */
  async cancelPayment(externalId: string): Promise<PaymentResult> {
    const order = new Order(client());
    const res = (await order.cancel({ id: externalId })) as MpOrderResponse;
    const paymentType = res.transactions?.payments?.[0]?.payment_method?.type;
    return toResult(res, paymentType);
  },
};

/**
 * A Orders API respondeu "não existe" (Bug-030): a notificação não é de uma
 * order da agência. O SDK lança objeto simples (`{ status: 404, ... }`) ou
 * `Error` com `status`/`cause`; qualquer outro erro continua sendo falha.
 */
export function isMercadoPagoNotFound(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as {
    status?: unknown;
    statusCode?: unknown;
    cause?: unknown;
  };
  if (e.status === 404 || e.statusCode === 404) return true;
  const causes = Array.isArray(e.cause) ? e.cause : [e.cause];
  return causes.some(
    (c) =>
      !!c &&
      typeof c === "object" &&
      ((c as { status?: unknown }).status === 404 ||
        (c as { code?: unknown }).code === "not_found" ||
        (c as { code?: unknown }).code === "order_not_found"),
  );
}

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

  // ⚠️ GOTCHA: o MP exige o `data.id` em MINÚSCULAS no manifesto quando ele é
  // alfanumérico. Na API clássica o id era numérico (lowercase = no-op), mas
  // a Orders API manda `ORD01KX...` (com letras MAIÚSCULAS) — usar o valor cru
  // fazia o HMAC nunca bater → webhook 401 "Falha na entrega". lowercase é
  // no-op pra id numérico, então é seguro aplicar sempre.
  const manifest = `id:${dataId.toLowerCase()};request-id:${xRequestId ?? ""};ts:${ts};`;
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
