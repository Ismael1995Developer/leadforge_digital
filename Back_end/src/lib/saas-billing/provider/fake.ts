/**
 * Provedor falso, exclusivamente local (Feature-015.3).
 *
 * Tudo em memória do processo: nenhuma chamada de rede, nenhuma credencial,
 * nenhum débito. O resultado é determinístico e configurável nos testes
 * (`setStatus`, `failNext`). O webhook usa HMAC-SHA256 com segredo próprio
 * (`SAAS_BILLING_WEBHOOK_SECRET`) para exercitar a verificação criptográfica
 * que um provedor real também exigirá.
 *
 * Formato da assinatura: cabeçalho `x-saas-signature: t=<segundos>,v1=<hex>`,
 * onde `v1 = HMAC_SHA256(segredo, "<t>.<corpo cru>")`.
 */

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { SaasBillingError } from "../types";
import type {
  CreateProviderChargeInput,
  ProviderCharge,
  ProviderPaymentStatus,
  SaasBillingProvider,
  WebhookInput,
  WebhookVerification,
} from "./types";

export const FAKE_PROVIDER_KEY = "fake";
export const FAKE_SIGNATURE_HEADER = "x-saas-signature";
/** Eventos mais velhos que isto (ou do futuro além disto) são recusados. */
export const FAKE_MAX_EVENT_AGE_MS = 5 * 60 * 1000;

const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");

/** Gera o cabeçalho de assinatura. Só para testes e simulação local. */
export function signFakeWebhook(
  secret: string,
  rawBody: string,
  timestampSec: number,
): string {
  const mac = createHmac("sha256", secret)
    .update(`${timestampSec}.${rawBody}`)
    .digest("hex");
  return `t=${timestampSec},v1=${mac}`;
}

interface StoredCharge extends ProviderCharge {
  idempotencyKey: string;
  chargeId: string;
}

export interface FakeProviderOptions {
  /** Segredo do webhook. Ausente = todo webhook é recusado (fail-closed). */
  webhookSecret?: string;
  maxEventAgeMs?: number;
  /** Status inicial das cobranças criadas. Padrão: pending. */
  initialStatus?: ProviderPaymentStatus;
}

export class FakeSaasBillingProvider implements SaasBillingProvider {
  readonly key = FAKE_PROVIDER_KEY;
  private readonly charges = new Map<string, StoredCharge>();
  private readonly byKey = new Map<string, string>();
  private readonly failures: Array<
    "create" | "get" | "cancel" | "cancel_subscription"
  > = [];
  /** Quantas chamadas cada operação recebeu (para os testes de idempotência). */
  readonly calls = {
    create: 0,
    get: 0,
    cancel: 0,
    refund: 0,
    cancelSubscription: 0,
  };
  /** Assinaturas recorrentes já canceladas (idempotente). */
  readonly cancelledSubscriptions = new Set<string>();
  private readonly refundsByKey = new Map<string, ProviderCharge>();

  constructor(private readonly options: FakeProviderOptions = {}) {}

  /** A próxima chamada da operação falha, como numa indisponibilidade. */
  failNext(
    operation: "create" | "get" | "cancel" | "cancel_subscription",
  ): void {
    this.failures.push(operation);
  }

  private maybeFail(
    operation: "create" | "get" | "cancel" | "cancel_subscription",
  ): void {
    const index = this.failures.indexOf(operation);
    if (index >= 0) {
      this.failures.splice(index, 1);
      throw new SaasBillingError(
        "PROVIDER_ERROR",
        "provedor simulado indisponível",
      );
    }
  }

  /** Muda o estado da cobrança, como se o pagador agisse no provedor. */
  setStatus(
    externalId: string,
    status: ProviderPaymentStatus,
    extra: { refundedCents?: number; amountCents?: number } = {},
  ): void {
    const charge = this.charges.get(externalId);
    if (!charge) throw new Error("cobrança simulada inexistente");
    charge.status = status;
    if (extra.refundedCents !== undefined) {
      charge.refundedCents = extra.refundedCents;
    }
    if (extra.amountCents !== undefined) charge.amountCents = extra.amountCents;
  }

  externalIdFor(idempotencyKey: string): string {
    return `fake_${sha256(idempotencyKey).slice(0, 20)}`;
  }

  async createCharge(
    input: CreateProviderChargeInput,
  ): Promise<ProviderCharge> {
    this.calls.create += 1;
    this.maybeFail("create");
    const existingId = this.byKey.get(input.idempotencyKey);
    if (existingId) {
      const existing = this.charges.get(existingId)!;
      if (
        existing.amountCents !== input.amountCents ||
        existing.chargeId !== input.chargeId
      ) {
        throw new SaasBillingError(
          "IDEMPOTENCY_CONFLICT",
          "a mesma chave foi usada com outro valor",
        );
      }
      return this.snapshot(existing);
    }
    const externalId = this.externalIdFor(input.idempotencyKey);
    const stored: StoredCharge = {
      externalId,
      status: this.options.initialStatus ?? "pending",
      amountCents: input.amountCents,
      currency: input.currency,
      refundedCents: 0,
      idempotencyKey: input.idempotencyKey,
      chargeId: input.chargeId,
    };
    this.charges.set(externalId, stored);
    this.byKey.set(input.idempotencyKey, externalId);
    return this.snapshot(stored);
  }

  async getCharge(externalId: string): Promise<ProviderCharge> {
    this.calls.get += 1;
    this.maybeFail("get");
    const charge = this.charges.get(externalId);
    if (!charge) {
      throw new SaasBillingError("PROVIDER_ERROR", "cobrança desconhecida");
    }
    return this.snapshot(charge);
  }

  async cancelCharge(
    externalId: string,
    idempotencyKey: string,
  ): Promise<ProviderCharge> {
    this.calls.cancel += 1;
    this.maybeFail("cancel");
    void idempotencyKey;
    const charge = this.charges.get(externalId);
    if (!charge) {
      throw new SaasBillingError("PROVIDER_ERROR", "cobrança desconhecida");
    }
    if (charge.status === "pending") charge.status = "cancelled";
    return this.snapshot(charge);
  }

  /** Cancela a recorrência (Feature-048.4): idempotente. */
  async cancelSubscription(subscriptionRef: string): Promise<void> {
    this.calls.cancelSubscription += 1;
    this.maybeFail("cancel_subscription");
    this.cancelledSubscriptions.add(subscriptionRef);
  }

  /** Estorno simulado (Feature-022.7): idempotente pela chave. */
  async refund(input: {
    externalId: string;
    amountCents: number;
    idempotencyKey: string;
  }): Promise<ProviderCharge> {
    this.calls.refund += 1;
    const replay = this.refundsByKey.get(input.idempotencyKey);
    if (replay) return replay;
    const charge = this.charges.get(input.externalId);
    if (!charge) {
      throw new SaasBillingError("PROVIDER_ERROR", "cobrança desconhecida");
    }
    const remaining = charge.amountCents - charge.refundedCents;
    if (
      (charge.status !== "approved" &&
        charge.status !== "partially_refunded") ||
      input.amountCents <= 0 ||
      input.amountCents > remaining
    ) {
      throw new SaasBillingError("PROVIDER_ERROR", "estorno recusado");
    }
    charge.refundedCents += input.amountCents;
    charge.status =
      charge.refundedCents >= charge.amountCents
        ? "refunded"
        : "partially_refunded";
    const snapshot = this.snapshot(charge);
    this.refundsByKey.set(input.idempotencyKey, snapshot);
    return snapshot;
  }

  verifyWebhook(input: WebhookInput): WebhookVerification {
    const secret = this.options.webhookSecret;
    if (!secret) return { ok: false, reason: "not_configured" };
    const header = input.headers[FAKE_SIGNATURE_HEADER];
    if (!header) return { ok: false, reason: "missing_signature" };

    // 1) assinatura, antes de olhar o corpo
    const match = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/.exec(header);
    if (!match) return { ok: false, reason: "malformed_signature" };
    const timestampSec = Number(match[1]);
    const expected = createHmac("sha256", secret)
      .update(`${timestampSec}.${input.rawBody}`)
      .digest();
    const received = Buffer.from(match[2], "hex");
    if (
      received.length !== expected.length ||
      !timingSafeEqual(received, expected)
    ) {
      return { ok: false, reason: "invalid_signature" };
    }

    // 2) janela de idade, sobre o instante assinado
    const age = input.now.getTime() - timestampSec * 1000;
    const maxAge = this.options.maxEventAgeMs ?? FAKE_MAX_EVENT_AGE_MS;
    if (age > maxAge || age < -maxAge) return { ok: false, reason: "stale" };

    // 3) só agora o corpo é interpretado
    let body: unknown;
    try {
      body = JSON.parse(input.rawBody);
    } catch {
      return { ok: false, reason: "malformed_body" };
    }
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      return { ok: false, reason: "malformed_body" };
    }
    const { eventId, externalId, type } = body as Record<string, unknown>;
    if (
      typeof eventId !== "string" ||
      eventId.length === 0 ||
      eventId.length > 200 ||
      typeof externalId !== "string" ||
      externalId.length === 0 ||
      externalId.length > 200 ||
      typeof type !== "string" ||
      type.length === 0 ||
      type.length > 100
    ) {
      return { ok: false, reason: "malformed_body" };
    }
    return {
      ok: true,
      event: {
        eventId,
        externalId,
        eventType: type,
        eventTimestamp: new Date(timestampSec * 1000),
        payloadDigest: sha256(input.rawBody),
      },
    };
  }

  private snapshot(charge: StoredCharge): ProviderCharge {
    return {
      externalId: charge.externalId,
      status: charge.status,
      amountCents: charge.amountCents,
      currency: charge.currency,
      refundedCents: charge.refundedCents,
    };
  }
}
