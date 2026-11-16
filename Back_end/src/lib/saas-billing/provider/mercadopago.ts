/**
 * Adaptador do Mercado Pago para assinaturas SaaS recorrentes — Feature-022.4.
 *
 * Usa a API de ASSINATURAS (`/preapproval`, sem plano associado): o titular
 * autoriza o cartão na página do Mercado Pago (`init_point`) e o Mercado Pago
 * debita a cada período. O LeadForge nunca recebe nem guarda dado de cartão.
 *
 * Correspondência com o modelo local (uma `SaasCharge` por período):
 * - `externalId` da tentativa = `pa:<preapprovalId>:<ordem do período>`; a
 *   ordem N é o N-ésimo débito (`authorized_payment`) da assinatura.
 * - O estado vem sempre de releitura (`getCharge`): assinatura, débito e
 *   pagamento. Webhook e retorno do navegador só disparam a releitura.
 * - Valor: o adaptador só o ajusta a partir de uma cobrança já calculada pelo
 *   servidor (`createCharge` recebe o centavo exato) e nunca devolve o valor
 *   do corpo de um evento.
 *
 * Pix e débito (Feature-033.A3) são cobrança AVULSA por período, fora do
 * `/preapproval` (que só aceita cartão de crédito):
 * - Pix: `POST /v1/payments` com `payment_method_id: "pix"`; guarda QR Code,
 *   copia-e-cola e validade.
 * - Débito: preferência do Checkout Pro restrita a cartão de débito
 *   (`excluded_payment_types` tira boleto e tudo o mais).
 * - `externalId` da tentativa = `ref:<referência>`, onde a referência
 *   (`lfp_<36 hex>` no Pix, `lfd_<36 hex>` no débito) é nossa e volta como
 *   `external_reference` em todo evento de pagamento: dá para resolver o
 *   evento sem consultar o nosso banco.
 *
 * Segurança:
 * - A conta tem de combinar com o modo (conferido em `/users/me` na primeira
 *   chamada): `sandbox` só opera com USUÁRIO DE TESTE; `live` (Feature-033.A1)
 *   só opera com conta REAL e recusa usuário de teste. Qualquer outra falha o
 *   fecha.
 * - Assinatura do webhook (`x-signature`, `ts` + `v1`) com HMAC-SHA256 e
 *   `timingSafeEqual`, janela de ±5 min, fail-closed sem segredo.
 * - Erro nunca carrega corpo de resposta, token ou e-mail: só código e status.
 */

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { SaasBillingError } from "../types";
import type {
  CreateProviderChargeInput,
  ProviderCharge,
  ProviderPaymentStatus,
  ResolveHooks,
  SaasBillingProvider,
  VerifiedWebhook,
  WebhookInput,
  WebhookVerification,
} from "./types";

export const MERCADOPAGO_PROVIDER_KEY = "mercadopago";
export const MERCADOPAGO_MAX_EVENT_AGE_MS = 5 * 60 * 1000;
const BASE_URL = "https://api.mercadopago.com";
const TIMEOUT_MS = 15_000;
const REF_PREFIX = "pa:";

type FetchFn = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface MercadoPagoSaasOptions {
  accessToken: string;
  /** Segredo do webhook. Ausente = todo webhook é recusado (fail-closed). */
  webhookSecret?: string;
  fetchFn?: FetchFn;
  baseUrl?: string;
  /** `sandbox` (padrão) exige conta de teste; `live` exige conta real. */
  mode?: "sandbox" | "live";
  /** Só testes: pula a conferência de conta de teste. */
  skipTestAccountCheck?: boolean;
}

const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");

const toCents = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.round(value * 100)
    : 0;

export function attemptExternalId(
  subscriptionRef: string,
  ordinal: number,
): string {
  return `${REF_PREFIX}${subscriptionRef}:${ordinal}`;
}

export function parseAttemptExternalId(
  externalId: string,
): { subscriptionRef: string; ordinal: number } | null {
  if (!externalId.startsWith(REF_PREFIX)) return null;
  const rest = externalId.slice(REF_PREFIX.length);
  const cut = rest.lastIndexOf(":");
  if (cut <= 0) return null;
  const ordinal = Number(rest.slice(cut + 1));
  const subscriptionRef = rest.slice(0, cut);
  if (!Number.isInteger(ordinal) || ordinal < 1) return null;
  if (!/^[A-Za-z0-9_-]{4,80}$/.test(subscriptionRef)) return null;
  return { subscriptionRef, ordinal };
}

const ONE_OFF_PREFIX = "ref:";
const REFERENCE_RE = /^lf[pd]_[0-9a-f]{36}$/;
/** Pix vale de 1 min a 30 dias no Mercado Pago; mantemos uma folga. */
const PIX_MIN_MS = 15 * 60 * 1000;
const PIX_MAX_MS = 30 * 24 * 60 * 60 * 1000;
/**
 * Tipos de pagamento que o Checkout Pro NÃO pode oferecer: só sobra o cartão de
 * débito (`debit_card`). Boleto (`ticket`) fica de fora por decisão do dono.
 */
export const DEBIT_ONLY_EXCLUDED_TYPES = [
  "ticket",
  "bank_transfer",
  "atm",
  "credit_card",
  "prepaid_card",
  "account_money",
  "digital_currency",
  "digital_wallet",
] as const;

export function oneOffExternalId(reference: string): string {
  return `${ONE_OFF_PREFIX}${reference}`;
}

export function parseOneOffExternalId(externalId: string): string | null {
  if (!externalId.startsWith(ONE_OFF_PREFIX)) return null;
  const reference = externalId.slice(ONE_OFF_PREFIX.length);
  return REFERENCE_RE.test(reference) ? reference : null;
}

const mpDate = (date: Date) => date.toISOString().replace("Z", "+00:00");

interface PaymentTransactionData {
  qr_code?: string;
  qr_code_base64?: string;
}
interface Preference {
  id?: string;
  init_point?: string;
}

interface Preapproval {
  id?: string;
  status?: string;
  init_point?: string;
  auto_recurring?: { transaction_amount?: number };
}
interface AuthorizedPayment {
  id?: number | string;
  preapproval_id?: string;
  status?: string;
  transaction_amount?: number;
  date_created?: string;
  payment?: { id?: number | string; status?: string };
}
interface Payment {
  id?: number | string;
  status?: string;
  transaction_amount?: number;
  transaction_amount_refunded?: number;
  external_reference?: string;
  date_created?: string;
  date_of_expiration?: string;
  point_of_interaction?: { transaction_data?: PaymentTransactionData };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export class MercadoPagoSaasProvider implements SaasBillingProvider {
  readonly key = MERCADOPAGO_PROVIDER_KEY;
  readonly recurring = true;
  private readonly fetchFn: FetchFn;
  private readonly baseUrl: string;
  private testAccount: Promise<void> | null = null;

  constructor(private readonly options: MercadoPagoSaasOptions) {
    this.fetchFn = options.fetchFn ?? (fetch as unknown as FetchFn);
    this.baseUrl = options.baseUrl ?? BASE_URL;
  }

  // ── HTTP ────────────────────────────────────────────────────────────────

  private async call<T>(
    method: "GET" | "POST" | "PUT",
    path: string,
    body?: unknown,
    idempotencyKey?: string,
    options: { skipGuard?: boolean } = {},
  ): Promise<T> {
    if (!options.skipGuard) await this.assertTestAccount();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.options.accessToken}`,
      "Content-Type": "application/json",
    };
    if (idempotencyKey) headers["X-Idempotency-Key"] = idempotencyKey;
    let res: Awaited<ReturnType<FetchFn>>;
    try {
      res = await this.fetchFn(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new SaasBillingError("PROVIDER_ERROR", "provedor indisponível");
    }
    if (!res.ok) {
      // Só o status: o corpo pode conter dado do pagador.
      throw new SaasBillingError(
        "PROVIDER_ERROR",
        `provedor respondeu ${res.status}`,
      );
    }
    return (await res.json()) as T;
  }

  /**
   * Fecha o adaptador quando a credencial não combina com o modo: `sandbox`
   * exige usuário de teste e `live` exige conta real. Falha = nada é chamado; a
   * próxima chamada tenta de novo.
   */
  private assertTestAccount(): Promise<void> {
    if (this.options.skipTestAccountCheck) return Promise.resolve();
    const live = this.options.mode === "live";
    this.testAccount ??= (async () => {
      const me = await this.call<Record<string, unknown>>(
        "GET",
        "/users/me",
        undefined,
        undefined,
        { skipGuard: true },
      );
      const email = typeof me.email === "string" ? me.email.toLowerCase() : "";
      const nickname = typeof me.nickname === "string" ? me.nickname : "";
      const isTest =
        email.endsWith("@testuser.com") || nickname.startsWith("TEST");
      if (live && isTest) {
        throw new SaasBillingError(
          "TEST_ACCOUNT_IN_LIVE",
          "credencial de usuário de teste em modo live",
        );
      }
      if (!live && !isTest) {
        throw new SaasBillingError(
          "NOT_TEST_ACCOUNT",
          "credencial não é de usuário de teste",
        );
      }
    })().catch((error) => {
      this.testAccount = null;
      throw error;
    });
    return this.testAccount;
  }

  // ── Cobrança ────────────────────────────────────────────────────────────

  async createCharge(
    input: CreateProviderChargeInput,
  ): Promise<ProviderCharge> {
    if (input.method === "pix" || input.method === "debit_card") {
      return this.createOneOff(input);
    }
    const recurring = input.recurring;
    if (!recurring) {
      throw new SaasBillingError(
        "PROVIDER_ERROR",
        "cobrança recorrente exige os dados da assinatura",
      );
    }
    const amount = input.amountCents / 100;
    if (recurring.subscriptionRef) {
      // Período seguinte: a assinatura já existe. Só alinha o valor, que é o
      // da cobrança calculada pelo servidor; o débito é do Mercado Pago.
      const current = await this.call<Preapproval>(
        "GET",
        `/preapproval/${recurring.subscriptionRef}`,
      );
      if (
        toCents(current.auto_recurring?.transaction_amount) !==
        input.amountCents
      ) {
        await this.call(
          "PUT",
          `/preapproval/${recurring.subscriptionRef}`,
          {
            auto_recurring: { transaction_amount: amount, currency_id: "BRL" },
          },
          input.idempotencyKey,
        );
      }
      return {
        externalId: attemptExternalId(
          recurring.subscriptionRef,
          recurring.periodOrdinal,
        ),
        status: "pending",
        amountCents: input.amountCents,
        currency: "BRL",
        refundedCents: 0,
        subscriptionRef: recurring.subscriptionRef,
      };
    }

    const created = await this.call<Preapproval>(
      "POST",
      "/preapproval",
      {
        reason: input.description.slice(0, 250),
        external_reference: recurring.externalReference.slice(0, 256),
        payer_email: recurring.payerEmail,
        back_url: recurring.backUrl,
        status: "pending",
        auto_recurring: {
          frequency: recurring.cycle === "yearly" ? 12 : 1,
          frequency_type: "months",
          transaction_amount: amount,
          currency_id: "BRL",
        },
      },
      input.idempotencyKey,
    );
    if (typeof created.id !== "string" || !created.id) {
      throw new SaasBillingError(
        "PROVIDER_ERROR",
        "resposta sem identificador",
      );
    }
    return {
      externalId: attemptExternalId(created.id, recurring.periodOrdinal),
      status: "pending",
      amountCents: input.amountCents,
      currency: "BRL",
      refundedCents: 0,
      subscriptionRef: created.id,
      checkoutUrl:
        typeof created.init_point === "string" ? created.init_point : undefined,
    };
  }

  // ── Pix e débito: cobrança avulsa (Feature-033.A3) ───────────────────────

  private async createOneOff(
    input: CreateProviderChargeInput,
  ): Promise<ProviderCharge> {
    const oneOff = input.oneOff;
    if (!oneOff || !REFERENCE_RE.test(oneOff.reference)) {
      throw new SaasBillingError(
        "PROVIDER_ERROR",
        "cobrança avulsa exige os dados do pagador",
      );
    }
    const amount = input.amountCents / 100;
    const externalId = oneOffExternalId(oneOff.reference);
    const base = {
      externalId,
      amountCents: input.amountCents,
      currency: "BRL",
      refundedCents: 0,
    };

    if (input.method === "pix") {
      const now = (input.now ?? new Date()).getTime();
      const expires = new Date(
        Math.min(
          Math.max(input.expiresAt.getTime(), now + PIX_MIN_MS),
          now + PIX_MAX_MS,
        ),
      );
      const payment = await this.call<Payment>(
        "POST",
        "/v1/payments",
        {
          transaction_amount: amount,
          description: input.description.slice(0, 250),
          payment_method_id: "pix",
          payer: { email: oneOff.payerEmail },
          external_reference: oneOff.reference,
          date_of_expiration: mpDate(expires),
        },
        input.idempotencyKey,
      );
      const data = payment.point_of_interaction?.transaction_data;
      if (typeof data?.qr_code !== "string" || !data.qr_code) {
        throw new SaasBillingError("PROVIDER_ERROR", "resposta sem código Pix");
      }
      const reportedExpiry = payment.date_of_expiration
        ? new Date(payment.date_of_expiration)
        : null;
      return {
        ...base,
        status: mapPaymentStatus(payment),
        pix: {
          qrCode: data.qr_code,
          qrCodeBase64:
            typeof data.qr_code_base64 === "string"
              ? data.qr_code_base64
              : null,
        },
        expiresAt:
          reportedExpiry && !Number.isNaN(reportedExpiry.getTime())
            ? reportedExpiry
            : expires,
      };
    }

    // Débito: Checkout Pro só com cartão de débito. O link vale pelo menos 2 dias
    // (o cliente pode pagar depois do vencimento) e no máximo 30.
    const now = (input.now ?? new Date()).getTime();
    const debitExpires = new Date(
      Math.min(
        Math.max(input.expiresAt.getTime(), now + 2 * 24 * 60 * 60 * 1000),
        now + PIX_MAX_MS,
      ),
    );
    const preference = await this.call<Preference>(
      "POST",
      "/checkout/preferences",
      {
        items: [
          {
            id: oneOff.reference.slice(0, 30),
            title: input.description.slice(0, 120),
            quantity: 1,
            unit_price: amount,
            currency_id: "BRL",
          },
        ],
        external_reference: oneOff.reference,
        payer: { email: oneOff.payerEmail },
        payment_methods: {
          excluded_payment_types: DEBIT_ONLY_EXCLUDED_TYPES.map((id) => ({
            id,
          })),
          installments: 1,
        },
        binary_mode: true,
        back_urls: {
          success: oneOff.backUrl,
          pending: oneOff.backUrl,
          failure: oneOff.backUrl,
        },
        auto_return: "approved",
        expires: true,
        expiration_date_to: mpDate(debitExpires),
      },
      input.idempotencyKey,
    );
    if (typeof preference.init_point !== "string" || !preference.init_point) {
      throw new SaasBillingError("PROVIDER_ERROR", "resposta sem link");
    }
    return {
      ...base,
      status: "pending",
      checkoutUrl: preference.init_point,
      expiresAt: debitExpires,
    };
  }

  /**
   * Estado de uma cobrança avulsa pela referência. Vale o pagamento que tem
   * dinheiro (aprovado, estornado, chargeback); senão o mais recente; sem
   * nenhum, ainda pendente (o titular não pagou).
   */
  private async getOneOff(
    reference: string,
    expected?: { amountCents: number },
  ): Promise<ProviderCharge> {
    const found = await this.call<{ results?: Payment[] }>(
      "GET",
      `/v1/payments/search?external_reference=${encodeURIComponent(reference)}&sort=date_created&criteria=desc&limit=20`,
    );
    const rows = (Array.isArray(found.results) ? found.results : []).filter(
      (row) => row.external_reference === reference,
    );
    const SETTLED = new Set([
      "approved",
      "authorized",
      "refunded",
      "charged_back",
    ]);
    const chosen =
      rows.find((row) => SETTLED.has(String(row.status))) ?? rows[0];
    const externalId = oneOffExternalId(reference);
    if (!chosen) {
      return {
        externalId,
        status: "pending",
        amountCents: expected?.amountCents ?? 0,
        currency: "BRL",
        refundedCents: 0,
      };
    }
    let status = mapPaymentStatus(chosen);
    // Débito: recusa ou desistência de UMA tentativa não encerra a cobrança, o
    // cliente pode tentar de novo no mesmo link. (Pix recusado é final.)
    if (
      reference.startsWith("lfd_") &&
      (status === "rejected" || status === "cancelled")
    ) {
      status = "pending";
    }
    return {
      externalId,
      status,
      amountCents: toCents(chosen.transaction_amount),
      currency: "BRL",
      refundedCents: toCents(chosen.transaction_amount_refunded),
      ...(chosen.id !== undefined &&
      chosen.id !== null &&
      SETTLED.has(String(chosen.status))
        ? { paymentRef: String(chosen.id) }
        : {}),
    };
  }

  private async debitsOf(
    subscriptionRef: string,
  ): Promise<AuthorizedPayment[]> {
    const found = await this.call<{ results?: AuthorizedPayment[] }>(
      "GET",
      `/authorized_payments/search?preapproval_id=${encodeURIComponent(subscriptionRef)}`,
    );
    const rows = Array.isArray(found.results) ? found.results : [];
    return [...rows].sort((a, b) =>
      String(a.date_created ?? "").localeCompare(String(b.date_created ?? "")),
    );
  }

  async getCharge(
    externalId: string,
    expected?: { amountCents: number },
  ): Promise<ProviderCharge> {
    const oneOff = parseOneOffExternalId(externalId);
    if (oneOff) return this.getOneOff(oneOff, expected);
    const ref = parseAttemptExternalId(externalId);
    if (!ref) {
      throw new SaasBillingError("PROVIDER_ERROR", "identificador inválido");
    }
    const subscription = await this.call<Preapproval>(
      "GET",
      `/preapproval/${ref.subscriptionRef}`,
    );
    const subscriptionAmount = toCents(
      subscription.auto_recurring?.transaction_amount,
    );
    const base = {
      externalId,
      currency: "BRL",
      refundedCents: 0,
      subscriptionRef: ref.subscriptionRef,
    };
    const debits = await this.debitsOf(ref.subscriptionRef);
    const debit = debits[ref.ordinal - 1];
    if (!debit) {
      return {
        ...base,
        amountCents: subscriptionAmount,
        status: subscription.status === "cancelled" ? "cancelled" : "pending",
      };
    }
    const debitAmount = toCents(debit.transaction_amount) || subscriptionAmount;
    if (debit.status === "scheduled" || debit.status === "recycling") {
      return { ...base, amountCents: debitAmount, status: "pending" };
    }
    if (debit.status === "cancelled") {
      return { ...base, amountCents: debitAmount, status: "rejected" };
    }
    const paymentId = debit.payment?.id;
    if (debit.status !== "processed" || paymentId === undefined) {
      return { ...base, amountCents: debitAmount, status: "unknown" };
    }
    const payment = await this.call<Payment>(
      "GET",
      `/v1/payments/${paymentId}`,
    );
    return {
      ...base,
      amountCents: toCents(payment.transaction_amount) || debitAmount,
      refundedCents: toCents(payment.transaction_amount_refunded),
      status: mapPaymentStatus(payment),
      paymentRef: String(paymentId),
    };
  }

  async cancelCharge(
    externalId: string,
    idempotencyKey: string,
    expected?: { amountCents: number },
  ): Promise<ProviderCharge> {
    const oneOff = parseOneOffExternalId(externalId);
    if (oneOff) {
      // Pix ainda pendente se cancela; o link do débito só expira sozinho (o
      // pagamento tardio, se vier, vira pendência de conciliação).
      const found = await this.call<{ results?: Payment[] }>(
        "GET",
        `/v1/payments/search?external_reference=${encodeURIComponent(oneOff)}&sort=date_created&criteria=desc&limit=20`,
      );
      for (const row of found.results ?? []) {
        if (row.external_reference === oneOff && row.status === "pending") {
          await this.call(
            "PUT",
            `/v1/payments/${row.id}`,
            { status: "cancelled" },
            idempotencyKey,
          );
        }
      }
      return this.getOneOff(oneOff, expected);
    }
    const ref = parseAttemptExternalId(externalId);
    if (!ref) {
      throw new SaasBillingError("PROVIDER_ERROR", "identificador inválido");
    }
    // Um débito isolado não se cancela; só a autorização ainda não concluída.
    if (ref.ordinal === 1) {
      const current = await this.call<Preapproval>(
        "GET",
        `/preapproval/${ref.subscriptionRef}`,
      );
      if (current.status === "pending") {
        await this.call(
          "PUT",
          `/preapproval/${ref.subscriptionRef}`,
          { status: "cancelled" },
          idempotencyKey,
        );
      }
    }
    return this.getCharge(externalId);
  }

  async resumeCheckoutUrl(
    subscriptionRef: string,
  ): Promise<string | undefined> {
    const current = await this.call<Preapproval>(
      "GET",
      `/preapproval/${subscriptionRef}`,
    );
    return current.status === "pending" &&
      typeof current.init_point === "string"
      ? current.init_point
      : undefined;
  }

  async cancelSubscription(subscriptionRef: string): Promise<void> {
    const current = await this.call<Preapproval>(
      "GET",
      `/preapproval/${subscriptionRef}`,
    );
    if (current.status === "cancelled") return;
    await this.call(
      "PUT",
      `/preapproval/${subscriptionRef}`,
      { status: "cancelled" },
      sha256(`saas-cancel:${subscriptionRef}`),
    );
  }

  async refund(input: {
    externalId: string;
    amountCents: number;
    idempotencyKey: string;
  }): Promise<ProviderCharge> {
    const before = await this.getCharge(input.externalId);
    if (!before.paymentRef) {
      throw new SaasBillingError(
        "PROVIDER_ERROR",
        "não há pagamento a estornar",
      );
    }
    const remaining = before.amountCents - before.refundedCents;
    if (input.amountCents <= 0 || input.amountCents > remaining) {
      throw new SaasBillingError("PROVIDER_ERROR", "valor de estorno inválido");
    }
    await this.call(
      "POST",
      `/v1/payments/${before.paymentRef}/refunds`,
      input.amountCents === before.amountCents
        ? {}
        : { amount: input.amountCents / 100 },
      input.idempotencyKey,
    );
    return this.getCharge(input.externalId);
  }

  // ── Webhook ─────────────────────────────────────────────────────────────

  verifyWebhook(input: WebhookInput): WebhookVerification {
    const secret = this.options.webhookSecret;
    if (!secret) return { ok: false, reason: "not_configured" };
    const header = input.headers["x-signature"];
    if (!header) return { ok: false, reason: "missing_signature" };
    let ts: string | undefined;
    let v1: string | undefined;
    for (const part of header.split(",")) {
      const [name, value] = part.split("=").map((piece) => piece.trim());
      if (name === "ts") ts = value;
      if (name === "v1") v1 = value;
    }
    if (!ts || !v1 || !/^\d{8,16}$/.test(ts) || !/^[0-9a-f]{64}$/i.test(v1)) {
      return { ok: false, reason: "malformed_signature" };
    }

    let body: unknown;
    try {
      body = JSON.parse(input.rawBody);
    } catch {
      return { ok: false, reason: "malformed_body" };
    }
    if (!isRecord(body) || !isRecord(body.data)) {
      return { ok: false, reason: "malformed_body" };
    }
    const dataIdRaw = body.data.id;
    const dataId =
      typeof dataIdRaw === "string" || typeof dataIdRaw === "number"
        ? String(dataIdRaw)
        : "";
    if (!dataId) return { ok: false, reason: "malformed_body" };

    // O identificador entra no manifesto assinado: um id forjado não passa.
    const manifestId = /^[A-Za-z0-9]+$/.test(dataId)
      ? dataId.toLowerCase()
      : dataId;
    const requestId = input.headers["x-request-id"];
    const manifest =
      `id:${manifestId};` +
      (requestId ? `request-id:${requestId};` : "") +
      `ts:${ts};`;
    const expected = createHmac("sha256", secret).update(manifest).digest();
    const given = Buffer.from(v1, "hex");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      return { ok: false, reason: "invalid_signature" };
    }

    const tsNumber = Number(ts);
    const tsMs = tsNumber > 1e11 ? tsNumber : tsNumber * 1000;
    const eventTimestamp = new Date(tsMs);
    if (Math.abs(input.now.getTime() - tsMs) > MERCADOPAGO_MAX_EVENT_AGE_MS) {
      return { ok: false, reason: "stale" };
    }

    const type =
      typeof body.type === "string" && body.type
        ? body.type
        : typeof body.topic === "string"
          ? body.topic
          : "";
    if (!type) return { ok: false, reason: "malformed_body" };
    return {
      ok: true,
      event: mercadoPagoNotificationEvent({
        body,
        type,
        dataId,
        ts,
        eventTimestamp,
        rawBody: input.rawBody,
      }),
    };
  }

  async resolveAttemptExternalId(
    event: VerifiedWebhook,
    hooks?: ResolveHooks,
  ): Promise<string | null> {
    const cut = event.externalId.indexOf(":");
    const type = event.externalId.slice(0, cut);
    const id = event.externalId.slice(cut + 1);
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) return null;
    if (type === "payment") return this.resolvePayment(id, hooks);
    if (CHARGEBACK_TOPICS.has(type)) {
      // Contestação (Bug-030): o evento traz o id da contestação; os
      // pagamentos contestados dizem a qual cobrança ela pertence.
      const chargeback = await this.findOrNull<Chargeback>(
        `/v1/chargebacks/${id}`,
      );
      for (const paymentId of chargeback?.payments ?? []) {
        const key = String(paymentId);
        if (!/^[A-Za-z0-9_-]{1,80}$/.test(key)) continue;
        const resolved = await this.resolvePayment(key, hooks);
        if (resolved) return resolved;
      }
      return null;
    }
    if (PREAPPROVAL_TOPICS.has(type)) return `${REF_PREFIX}${id}:*`;
    if (type === "subscription_authorized_payment") {
      const debit = await this.call<AuthorizedPayment>(
        "GET",
        `/authorized_payments/${id}`,
      );
      if (typeof debit.preapproval_id !== "string") return null;
      const debits = await this.debitsOf(debit.preapproval_id);
      const index = debits.findIndex((row) => String(row.id) === id);
      return index < 0
        ? `${REF_PREFIX}${debit.preapproval_id}:*`
        : attemptExternalId(debit.preapproval_id, index + 1);
    }
    return null;
  }

  /**
   * Pagamento avulso (Pix/débito): a referência da tentativa volta no
   * pagamento. Pagamento da assinatura recorrente volta com o id da
   * `SaasSubscription`; com `hooks`, cai na preapproval dela (Bug-030).
   * Qualquer outro pagamento não é do SaaS (`null`).
   */
  private async resolvePayment(
    id: string,
    hooks?: ResolveHooks,
  ): Promise<string | null> {
    const payment = await this.findOrNull<Payment>(`/v1/payments/${id}`);
    const reference = payment?.external_reference;
    if (typeof reference !== "string" || !reference) return null;
    if (REFERENCE_RE.test(reference)) return oneOffExternalId(reference);
    if (!hooks?.preapprovalForReference) return null;
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(reference)) return null;
    const preapproval = await hooks.preapprovalForReference(reference);
    return preapproval ? `${REF_PREFIX}${preapproval}:*` : null;
  }

  /**
   * 404: recurso que não existe para nós (ex.: notificação de teste do painel
   * ou pagamento da agência). Qualquer outra falha segue como
   * indisponibilidade e repete.
   */
  private async findOrNull<T>(path: string): Promise<T | null> {
    try {
      return await this.call<T>("GET", path);
    } catch (error) {
      if (
        error instanceof SaasBillingError &&
        error.message === "provedor respondeu 404"
      ) {
        return null;
      }
      throw error;
    }
  }
}

/** Tópicos de assinatura recorrente: o evento vale para a preapproval toda. */
const PREAPPROVAL_TOPICS = new Set(["subscription_preapproval", "preapproval"]);
/** Tópicos de contestação (o MP usa os dois nomes). */
const CHARGEBACK_TOPICS = new Set(["chargebacks", "topic_chargebacks_wh"]);

/** Tópicos que, chegando pela rota da agência, só podem ser do SaaS. */
export const SAAS_ONLY_TOPICS: ReadonlySet<string> = new Set([
  ...PREAPPROVAL_TOPICS,
  "subscription_authorized_payment",
  ...CHARGEBACK_TOPICS,
]);

interface Chargeback {
  id?: number | string;
  payments?: Array<number | string>;
}

/**
 * Evento verificado a partir de uma notificação do Mercado Pago já
 * autenticada. Usado pela rota do SaaS (depois de `verifyWebhook`) e pela
 * rota da agência (Bug-030, depois da verificação dela): o `eventId` sai do
 * mesmo jeito nas duas, então `@@unique(provider, eventId)` deduplica a mesma
 * notificação chegando pelas duas rotas.
 */
export function mercadoPagoNotificationEvent(input: {
  body: unknown;
  type: string;
  dataId: string;
  ts: string;
  eventTimestamp: Date;
  rawBody: string;
}): VerifiedWebhook {
  const body = isRecord(input.body) ? input.body : {};
  const notificationId =
    typeof body.id === "string" || typeof body.id === "number"
      ? String(body.id)
      : `${input.type}:${input.dataId}:${input.ts}`;
  return {
    eventId: notificationId.slice(0, 120),
    externalId: `${input.type}:${input.dataId}`.slice(0, 160),
    eventType: input.type.slice(0, 80),
    eventTimestamp: input.eventTimestamp,
    payloadDigest: sha256(input.rawBody),
  };
}

/** `ts` do cabeçalho `x-signature` do Mercado Pago (já verificado). */
export function mercadoPagoSignatureTs(header: string | null | undefined): {
  ts: string;
  at: Date;
} | null {
  if (!header) return null;
  for (const part of header.split(",")) {
    const [name, value] = part.split("=").map((piece) => piece.trim());
    if (name === "ts" && value && /^\d{8,16}$/.test(value)) {
      const n = Number(value);
      return { ts: value, at: new Date(n > 1e11 ? n : n * 1000) };
    }
  }
  return null;
}

function mapPaymentStatus(payment: Payment): ProviderPaymentStatus {
  const refunded = toCents(payment.transaction_amount_refunded);
  switch (payment.status) {
    case "approved":
    case "authorized":
      return refunded > 0 ? "partially_refunded" : "approved";
    case "refunded":
      return "refunded";
    case "charged_back":
      return "charged_back";
    case "cancelled":
      return "cancelled";
    case "rejected":
      return "rejected";
    case "pending":
    case "in_process":
    case "in_mediation":
      return "pending";
    default:
      return "unknown";
  }
}
