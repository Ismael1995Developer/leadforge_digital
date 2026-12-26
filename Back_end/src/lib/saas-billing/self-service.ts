/**
 * APIs do titular para contratar uma assinatura SaaS em modo SIMULADO
 * (Feature-015.4).
 *
 * - Tudo fica atrás de `SAAS_BILLING_MODE=simulated` e fora de produção: com o
 *   padrão (`off`) nenhuma operação existe (resposta 404 na borda).
 * - A organização vem do vínculo do usuário autenticado, nunca do corpo.
 * - O valor sai de `priceCharge` sobre o snapshot da versão; o navegador só
 *   devolve o hash da cotação que viu e o aceite dos termos.
 * - A confirmação de pagamento usa o provedor falso e o mesmo caminho do
 *   webhook e da conciliação (`reconcileAttempts`): nenhum atalho concede
 *   direito. Sem rede, sem Mercado Pago, sem rota pública de webhook.
 */

import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@backend/lib/prisma";
import { consumeSharedRateLimit } from "../rate-limit-store";
import {
  SaasCatalogError,
  parseOfferSnapshot,
} from "../saas-catalog/publication";
import { loadPackageLabels } from "../saas-catalog/package-labels";
import { toPublicOffer } from "../saas-catalog/public-offer";
import { loadEffectiveRights } from "../saas-catalog/repository";
import { HolderError, resolveHolder, type Holder } from "./holder";
import { ReceiptError } from "./receipt";
import { effectiveSaasBillingMode, type SaasBillingMode } from "./mode";
import {
  allowedPaymentMethods,
  isOneOffMethod,
  SAAS_PAYMENT_METHODS,
  type SaasPaymentMethodCode,
} from "./payment-method";
import {
  defaultCheckoutBackUrl,
  reconcileAttempts,
  startPayment,
} from "./payments";
import { FakeSaasBillingProvider } from "./provider/fake";
import { getSaasBillingProvider } from "./provider/registry";
import {
  buildQuote,
  SUBSCRIPTION_TERMS_VERSION,
  verifyPresentedQuote,
} from "./quote";
import { buildRenewalTerms } from "./renewal-terms";
import { requestRefund } from "./refunds";
import { assertTwoFactorUnlessFirstPurchase } from "./first-purchase";
import { notifyRefundRequested } from "../saas-notifications/events";
import { createSubscriptionIntent } from "./repository";
import { loadOrganizationAgreement } from "../saas-agreements/join";
import { previewChargeAdjustments } from "./adjustments";
import { SaasBillingError } from "./types";
import {
  holderRefundRequestSchema,
  idempotencyKeySchema,
  simulateRequestSchema,
  subscribeInputSchema,
  subscribeRequestSchema,
} from "./validation";
import { lockSubscription } from "./locks";
import { saasTransaction } from "./transaction";

export interface BillingContext {
  now: Date;
  mode?: SaasBillingMode;
}

export function assertEnabled(mode: SaasBillingMode | undefined): void {
  if (effectiveSaasBillingMode(mode) === "off") {
    throw new SaasBillingError("BILLING_DISABLED", "indisponível");
  }
}

export async function limit(key: string, max: number): Promise<void> {
  const result = await consumeSharedRateLimit(key, max, 60_000);
  if (!result.ok) {
    throw new HolderError(
      "RATE_LIMITED",
      "Muitas tentativas. Tente novamente mais tarde.",
      { retryAfterSeconds: Math.max(1, Math.ceil(result.retryAfterSeconds)) },
    );
  }
}

/**
 * Bug-030: a mesma tentativa conferida há menos que isto não volta ao MP a
 * cada consulta da tela (várias abas, "Já paguei" repetido). Fica no banco
 * (`lastCheckedAt`), então vale entre abas e instâncias.
 */
export const REFRESH_MIN_INTERVAL_MS = 5_000;

// ---------------------------------------------------------------------------
// Visões (nunca expõem titular, hash interno, chave de idempotência ou payload)
// ---------------------------------------------------------------------------

/** O que o titular precisa para pagar a cobrança aberta (Feature-033.A5). */
export interface PaymentView {
  method: SaasPaymentMethodCode;
  /** Link do Mercado Pago (cartão ou débito). */
  checkoutUrl: string | null;
  pix: {
    qrCode: string;
    qrCodeBase64: string | null;
    expiresAt: string | null;
  } | null;
  /** Validade do Pix ou do link do débito. */
  expiresAt: string | null;
}

export interface ChargeView {
  id: string;
  status: string;
  amountCents: number;
  currency: string;
  dueAt: string;
  periodStart: string;
  periodEnd: string;
  /** Só na cobrança aberta: a tentativa de pagamento em andamento, se houver. */
  payment?: PaymentView | null;
}

export interface SubscriptionView {
  id: string;
  productKey: string;
  packageCode: string;
  pendingPackageCode: string | null;
  billingCycle: string;
  /** Forma de pagamento escolhida (033.A2). */
  paymentMethod: SaasPaymentMethodCode;
  status: string;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  createdAt: string;
  openCharge: ChargeView | null;
  /** Última cobrança paga: base do pedido de estorno do titular (D4). */
  lastPaidCharge: (ChargeView & { paidAt: string | null }) | null;
  /** Mudança de plano agendada para o próximo período, se houver (D21). */
  pendingChange: { toPackage: string; effectivePeriodStart: string } | null;
  /** Complementos vivos e encerrados; nada é apagado (D26). */
  addons: {
    addonKey: string;
    status: string;
    effectiveFromPeriodStart: string;
    startedAt: string | null;
    endsAt: string | null;
  }[];
  /** Últimos pedidos de mudança. Sem autor, hash ou chave de idempotência. */
  changes: {
    kind: string;
    status: string;
    toPackage: string | null;
    addonKey: string | null;
    requestedAt: string;
    effectivePeriodStart: string;
  }[];
}

type SubscriptionRow = Prisma.SaasSubscriptionGetPayload<{
  include: {
    product: { select: { key: true } };
    charges: { include: { attempts: true } };
    addons: true;
    changes: true;
  };
}>;

function paymentView(
  charge: SubscriptionRow["charges"][number],
): PaymentView | null {
  const attempt = [...charge.attempts]
    .filter((a) => a.status === "initiated" || a.status === "pending")
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  if (!attempt) return null;
  return {
    method: attempt.paymentMethod,
    checkoutUrl: safeCheckoutUrl(attempt.checkoutUrl ?? undefined),
    pix: attempt.pixQrCode
      ? {
          qrCode: attempt.pixQrCode,
          qrCodeBase64: attempt.pixQrCodeBase64,
          expiresAt: attempt.expiresAt?.toISOString() ?? null,
        }
      : null,
    expiresAt: attempt.expiresAt?.toISOString() ?? null,
  };
}

function chargeView(
  charge: SubscriptionRow["charges"][number],
  withPayment = false,
): ChargeView {
  return {
    id: charge.id,
    status: charge.status,
    amountCents: charge.amountCents,
    currency: charge.currency,
    dueAt: charge.dueAt.toISOString(),
    periodStart: charge.periodStart.toISOString(),
    periodEnd: charge.periodEnd.toISOString(),
    ...(withPayment ? { payment: paymentView(charge) } : {}),
  };
}

function subscriptionView(row: SubscriptionRow): SubscriptionView {
  const open = row.charges.find((charge) => charge.status === "open");
  const paid = row.charges.find((charge) => charge.status === "paid");
  return {
    id: row.id,
    productKey: row.product.key,
    packageCode: row.packageCode,
    pendingPackageCode: row.pendingPackageCode,
    billingCycle: row.billingCycle,
    paymentMethod: row.paymentMethod,
    status: row.status,
    currentPeriodStart: row.currentPeriodStart?.toISOString() ?? null,
    currentPeriodEnd: row.currentPeriodEnd?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    openCharge: open ? chargeView(open, true) : null,
    lastPaidCharge: paid
      ? { ...chargeView(paid), paidAt: paid.paidAt?.toISOString() ?? null }
      : null,
    pendingChange:
      row.pendingPackageCode && row.currentPeriodEnd
        ? {
            toPackage: row.pendingPackageCode,
            effectivePeriodStart: row.currentPeriodEnd.toISOString(),
          }
        : null,
    addons: row.addons.map((addon) => ({
      addonKey: addon.addonKey,
      status: addon.status,
      effectiveFromPeriodStart: addon.effectiveFromPeriodStart.toISOString(),
      startedAt: addon.startedAt?.toISOString() ?? null,
      endsAt: addon.endsAt?.toISOString() ?? null,
    })),
    changes: row.changes.map((change) => ({
      kind: change.kind,
      status: change.status,
      toPackage: change.toPackage,
      addonKey: change.addonKey,
      requestedAt: change.requestedAt.toISOString(),
      effectivePeriodStart: change.effectivePeriodStart.toISOString(),
    })),
  };
}

const withProductAndCharges = {
  product: { select: { key: true } },
  charges: {
    orderBy: { periodStart: "desc" as const },
    take: 3,
    include: { attempts: true },
  },
  addons: { orderBy: { createdAt: "asc" as const } },
  changes: { orderBy: { requestedAt: "desc" as const }, take: 10 },
} satisfies Prisma.SaasSubscriptionInclude;

// ---------------------------------------------------------------------------
// Cotação
// ---------------------------------------------------------------------------

export async function getQuote(
  userId: string,
  rawRequest: unknown,
  context: BillingContext,
  /** Cupom digitado (Feature-038.3): só para a prévia; o valor é recalculado ao contratar. */
  couponCode?: string | null,
) {
  assertEnabled(context.mode);
  const request = subscribeInputSchema.parse(rawRequest);
  const holder = await resolveHolder(userId, { requireTwoFactor: false });
  await limit(`saas-quote:${userId}`, 30);
  const { quote, hash } = await buildQuote(
    prisma,
    holder.scope,
    request,
    context.now,
  );
  return {
    quote: {
      productKey: quote.productKey,
      packageCode: quote.packageCode,
      billingCycle: quote.billingCycle,
      amountCents: quote.amountCents,
      currency: quote.currency,
      termsVersion: quote.termsVersion,
      issuedAt: quote.issuedAt,
      expiresAt: quote.expiresAt,
    },
    quoteHash: hash,
    // Regras de renovação mostradas antes de pagar (048.3): calculadas aqui.
    renewalTerms: buildRenewalTerms(quote.billingCycle, context.now),
    // Prévia do abatimento (cupom + crédito). A cotação em si segue o preço de lista.
    adjustments: await previewChargeAdjustments(prisma, {
      organizationId: holder.organizationId,
      productKey: quote.productKey,
      packageCode: quote.packageCode,
      billingCycle: quote.billingCycle,
      baseCents: quote.amountCents,
      couponCode: couponCode ? couponCode.trim().toUpperCase() : null,
      now: context.now,
    }),
    // Feature-078: adesão da organização, para a tela explicar "em análise".
    agreement: await loadOrganizationAgreement(
      prisma,
      holder.organizationId,
      quote.productKey,
    ),
  };
}

// ---------------------------------------------------------------------------
// Contratar (cria a assinatura pendente e a primeira cobrança, sem direito)
// ---------------------------------------------------------------------------

export async function subscribe(
  userId: string,
  input: { body: unknown; idempotencyKey: unknown },
  context: BillingContext,
) {
  assertEnabled(context.mode);
  const body = subscribeRequestSchema.parse(input.body);
  const requestKey = idempotencyKeySchema.parse(input.idempotencyKey);
  // Feature-036: 2FA fora só da PRIMEIRA compra (decisão do dono).
  const holder = await resolveHolder(userId, { requireTwoFactor: false });
  await assertTwoFactorUnlessFirstPurchase(prisma, {
    userId,
    organizationId: holder.organizationId,
    productKey: body.productKey,
  });
  await limit(`saas-subscribe:${userId}`, 10);

  if (body.consent.termsVersion !== SUBSCRIPTION_TERMS_VERSION) {
    throw new SaasBillingError(
      "TERMS_NOT_ACCEPTED",
      "os termos aceitos não são os vigentes",
    );
  }
  const request = {
    productKey: body.productKey,
    packageCode: body.packageCode,
    billingCycle: body.billingCycle,
  };
  await verifyPresentedQuote(
    prisma,
    holder.scope,
    request,
    { hash: body.quote.hash, issuedAt: body.quote.issuedAt },
    context.now,
  );

  try {
    const result = await saasTransaction(prisma, (tx) =>
      createSubscriptionIntent(tx, {
        scope: holder.scope,
        holderUserId: holder.userId,
        request,
        requestKey,
        consentQuoteHash: body.quote.hash,
        couponCode: body.cupom ?? null,
        consentMeta: {
          termsVersion: body.consent.termsVersion,
          quoteIssuedAt: body.quote.issuedAt,
        },
        now: context.now,
      }),
    );
    const row = await prisma.saasSubscription.findUniqueOrThrow({
      where: { id: result.subscription.id },
      include: withProductAndCharges,
    });
    return { created: result.created, subscription: subscriptionView(row) };
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      // Corrida que o lock não pegou: o índice parcial segurou a segunda.
      throw new SaasBillingError(
        "ALREADY_SUBSCRIBED",
        "já existe assinatura em andamento para este produto",
      );
    }
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Consulta
// ---------------------------------------------------------------------------

async function rightsSummary(holder: Holder, row: SubscriptionRow, now: Date) {
  try {
    const rights = await loadEffectiveRights(
      prisma,
      holder.scope,
      row.product.key as "leadforge_flow" | "erp_juridico",
      { now },
    );
    return {
      paidPackageApplies: rights.paidPackageApplies,
      promotionApplies: rights.promotionApplies,
      generatesInvoice: rights.generatesInvoice,
    };
  } catch {
    return null;
  }
}

export async function getStatus(userId: string, context: BillingContext) {
  assertEnabled(context.mode);
  const holder = await resolveHolder(userId, { requireTwoFactor: false });
  const holderUser = await prisma.user.findUnique({
    where: { id: userId },
    select: { twoFactorEnabled: true },
  });
  const rows = await prisma.saasSubscription.findMany({
    where: { organizationId: holder.organizationId },
    include: withProductAndCharges,
    orderBy: { createdAt: "desc" },
    take: 20,
  });
  const latest = rows[0];
  // Transição de versão pendente (proposta ou agendada): só o que o titular
  // precisa ver; sem autor, motivo interno ou chaves.
  const transition = await prisma.saasVersionTransition.findFirst({
    where: {
      organizationId: holder.organizationId,
      OR: [
        { status: "scheduled" },
        // Proposta vencida já não pode ser aceita: não é mostrada como pendente.
        { status: "proposed", proposalExpiresAt: { gt: context.now } },
      ],
    },
    select: {
      id: true,
      status: true,
      requiresConsent: true,
      effectiveKind: true,
      effectiveAt: true,
      proposalExpiresAt: true,
      quoteHash: true,
      plan: true,
    },
  });
  const plan = (transition?.plan ?? null) as {
    price?: {
      currentCents: number;
      nextCents: number;
      increase: boolean;
    } | null;
    notices?: { code: string; detail: string }[];
  } | null;
  return {
    organization: { name: holder.organizationName },
    /** Contratar exige 2FA: a tela avisa ANTES do botão (033.A5). */
    twoFactorEnabled: holderUser?.twoFactorEnabled === true,
    paymentMethods: allowedPaymentMethods(),
    versionTransition: transition
      ? {
          id: transition.id,
          status: transition.status,
          requiresConsent: transition.requiresConsent,
          effectiveKind: transition.effectiveKind,
          effectiveAt: transition.effectiveAt?.toISOString() ?? null,
          proposalExpiresAt:
            transition.proposalExpiresAt?.toISOString() ?? null,
          // O hash só vale ao titular enquanto ele ainda precisa consentir.
          quoteHash:
            transition.status === "proposed" ? transition.quoteHash : null,
          price: plan?.price ?? null,
          notices: plan?.notices ?? [],
        }
      : null,
    subscriptions: rows.map(subscriptionView),
    rights: latest ? await rightsSummary(holder, latest, context.now) : null,
  };
}

// ---------------------------------------------------------------------------
// Checkout (Feature-022.8)
// ---------------------------------------------------------------------------

/** Só o domínio do Mercado Pago, em https, recebe o titular. */
const CHECKOUT_HOST =
  /(^|\.)(mercadopago\.com(\.br)?|mercadolibre\.com|mercadolivre\.com\.br)$/i;

export function safeCheckoutUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || !CHECKOUT_HOST.test(url.hostname)) {
      return null;
    }
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * A oferta que ESTA organização pode contratar: a da versão congelada no
 * vínculo dela (D28), pelo mesmo mapeador do site. É a mesma que a cotação usa.
 * Sem preço comercial nessa versão, devolve `offer: null`.
 */
export async function getOrganizationOffer(
  userId: string,
  rawQuery: unknown,
  context: BillingContext,
) {
  assertEnabled(context.mode);
  const { productKey } = subscribeInputSchema
    .pick({ productKey: true })
    .parse(rawQuery);
  const holder = await resolveHolder(userId, { requireTwoFactor: false });
  const binding = await prisma.saasOrganizationProduct.findFirst({
    where: {
      organizationId: holder.organizationId,
      product: { key: productKey },
    },
    include: { offerVersion: true },
  });
  if (!binding?.offerVersion.publishedAt) return { offer: null };
  return {
    offer: toPublicOffer(
      productKey,
      binding.offerVersion.versionNumber,
      parseOfferSnapshot(binding.offerVersion.snapshot),
      await loadPackageLabels(prisma),
    ),
  };
}

const checkoutSubscriptionSchema = z
  .object({ subscriptionId: z.string().regex(/^[a-zA-Z0-9_-]{8,40}$/) })
  .strict();

const startCheckoutSchema = checkoutSubscriptionSchema
  .extend({ paymentMethod: z.enum(SAAS_PAYMENT_METHODS).optional() })
  .strict();

/**
 * Troca a forma de pagamento da assinatura AGORA (Feature-033, decisão do
 * dono). Ordem pensada para nunca cobrar em dobro:
 * 1) saindo do cartão recorrente, a assinatura no Mercado Pago é cancelada
 *    ANTES de qualquer gravação (se falhar, nada muda e o titular tenta de novo);
 * 2) uma transação grava a forma nova, solta o vínculo com a assinatura antiga
 *    (entrar no cartão de novo cria uma nova, já para a cobrança vigente) e
 *    registra o evento da troca.
 * A tentativa em andamento é cancelada por `startPayment` (aqui e no provedor).
 */
export async function switchPaymentMethod(
  holder: Holder,
  subscriptionId: string,
  to: SaasPaymentMethodCode,
  provider: NonNullable<ReturnType<typeof getSaasBillingProvider>>,
  now: Date,
): Promise<void> {
  const current = await prisma.saasSubscription.findFirst({
    where: { id: subscriptionId, organizationId: holder.organizationId },
    select: {
      paymentMethod: true,
      externalProvider: true,
      externalSubscriptionId: true,
    },
  });
  if (!current) {
    throw new SaasBillingError(
      "SUBSCRIPTION_NOT_FOUND",
      "assinatura inexistente",
    );
  }
  if (current.paymentMethod === to) return;
  const oldRef =
    current.paymentMethod === "credit_card" &&
    current.externalProvider === provider.key
      ? current.externalSubscriptionId
      : null;
  if (oldRef) {
    if (!provider.cancelSubscription) {
      throw new SaasBillingError("PROVIDER_ERROR", "provedor indisponível");
    }
    try {
      await provider.cancelSubscription(oldRef);
    } catch {
      throw new SaasBillingError("PROVIDER_ERROR", "provedor indisponível");
    }
  }
  await saasTransaction(prisma, async (tx) => {
    await lockSubscription(tx, subscriptionId);
    const fresh = await tx.saasSubscription.findUniqueOrThrow({
      where: { id: subscriptionId },
      select: { paymentMethod: true },
    });
    if (fresh.paymentMethod === to) return;
    await tx.saasSubscription.update({
      where: { id: subscriptionId },
      data: {
        paymentMethod: to,
        ...(oldRef
          ? { externalProvider: null, externalSubscriptionId: null }
          : {}),
      },
    });
    await tx.saasBillingEvent.create({
      data: {
        subscriptionId,
        source: "customer",
        dedupKey: `payment_method_changed:${subscriptionId}:${fresh.paymentMethod}:${to}:${now.getTime()}`,
        type: "payment_method_changed",
        safeFields: {
          from: fresh.paymentMethod,
          to,
          providerSubscriptionCancelled: Boolean(oldRef),
        },
        actorUserId: holder.userId,
      },
    });
  });
}

/**
 * Leva o titular ao pagamento da cobrança aberta, pela forma escolhida:
 * cartão (link do Mercado Pago, assinatura recorrente), débito (link do
 * Checkout Pro) ou Pix (QR Code e copia-e-cola). O valor é o da cobrança
 * congelada; nada é ativado aqui: o direito só nasce quando o servidor relê o
 * pagamento (`refreshCheckout`/webhook/conciliação).
 */
export async function startCheckout(
  userId: string,
  rawBody: unknown,
  context: BillingContext,
) {
  assertEnabled(context.mode);
  const body = startCheckoutSchema.parse(rawBody);
  const holder = await resolveHolder(userId, { requireTwoFactor: false });
  await limit(`saas-checkout:${userId}`, 10);

  const subscription = await prisma.saasSubscription.findFirst({
    where: { id: body.subscriptionId, organizationId: holder.organizationId },
    select: {
      id: true,
      paymentMethod: true,
      product: { select: { key: true } },
    },
  });
  if (!subscription) {
    throw new SaasBillingError(
      "SUBSCRIPTION_NOT_FOUND",
      "assinatura inexistente",
    );
  }
  // Feature-036: pagar (e trocar Pix ↔ cartão) a assinatura que ainda nunca
  // foi paga dispensa o 2FA; depois do primeiro pagamento, volta a exigir.
  await assertTwoFactorUnlessFirstPurchase(prisma, {
    userId,
    organizationId: holder.organizationId,
    productKey: subscription.product.key,
  });
  const method: SaasPaymentMethodCode =
    body.paymentMethod ?? subscription.paymentMethod;
  if (!allowedPaymentMethods().includes(method)) {
    throw new SaasBillingError(
      "PAYMENT_METHOD_UNAVAILABLE",
      "forma de pagamento indisponível",
    );
  }
  const provider = getSaasBillingProvider(context.mode);
  if (!provider?.recurring) {
    throw new SaasBillingError("BILLING_DISABLED", "indisponível");
  }
  if (method !== subscription.paymentMethod) {
    await switchPaymentMethod(
      holder,
      subscription.id,
      method,
      provider,
      context.now,
    );
  }
  const charge = await prisma.saasCharge.findFirst({
    where: {
      subscriptionId: subscription.id,
      organizationId: holder.organizationId,
      status: "open",
    },
    orderBy: { periodStart: "asc" },
  });
  if (!charge) {
    // Período já pago: a troca vale para a próxima cobrança, que sai com a
    // forma nova (e o e-mail com o link).
    if (method !== subscription.paymentMethod) {
      return {
        status: "method_changed" as const,
        method,
        checkoutUrl: null,
        pix: null,
        expiresAt: null,
      };
    }
    throw new SaasBillingError("CHARGE_NOT_OPEN", "não há cobrança aberta");
  }
  const started = await startPayment(prisma, {
    subscriptionId: subscription.id,
    chargeId: charge.id,
    provider,
    now: context.now,
    mode: context.mode,
    method,
    backUrl: defaultCheckoutBackUrl(process.env, subscription.product.key),
  });
  if (started.outcome === "provider_error") {
    throw new SaasBillingError("PROVIDER_ERROR", "provedor indisponível");
  }
  const attempt = await prisma.saasPaymentAttempt.findUnique({
    where: { id: started.attemptId },
    select: {
      checkoutUrl: true,
      pixQrCode: true,
      pixQrCodeBase64: true,
      expiresAt: true,
    },
  });
  // Retomar um pagamento já iniciado devolve o link de novo (cartão: relê o
  // provedor; débito e Pix: o que ficou guardado na tentativa).
  const checkoutUrl = safeCheckoutUrl(
    started.checkoutUrl ??
      attempt?.checkoutUrl ??
      (isOneOffMethod(method)
        ? undefined
        : await resumeCheckoutUrl(subscription.id, provider)),
  );
  const pix = attempt?.pixQrCode
    ? {
        qrCode: attempt.pixQrCode,
        qrCodeBase64: attempt.pixQrCodeBase64,
        expiresAt: attempt.expiresAt?.toISOString() ?? null,
      }
    : null;
  if (started.status === "pending" && !checkoutUrl && !pix) {
    throw new SaasBillingError(
      "PROVIDER_ERROR",
      "link de pagamento indisponível",
    );
  }
  return {
    status: started.status,
    method,
    checkoutUrl,
    pix,
    expiresAt: attempt?.expiresAt?.toISOString() ?? null,
  };
}

async function resumeCheckoutUrl(
  subscriptionId: string,
  provider: NonNullable<ReturnType<typeof getSaasBillingProvider>>,
): Promise<string | undefined> {
  if (!provider.resumeCheckoutUrl) return undefined;
  const row = await prisma.saasSubscription.findUnique({
    where: { id: subscriptionId },
    select: { externalProvider: true, externalSubscriptionId: true },
  });
  if (row?.externalProvider !== provider.key || !row.externalSubscriptionId) {
    return undefined;
  }
  return provider.resumeCheckoutUrl(row.externalSubscriptionId);
}

/**
 * Chamado quando o titular volta do Mercado Pago (e pelo botão "Atualizar").
 * Não confia em nada do navegador: relê as tentativas abertas da assinatura no
 * provedor e só então devolve o estado. Seguro de repetir.
 */
export async function refreshCheckout(
  userId: string,
  rawBody: unknown,
  context: BillingContext,
) {
  assertEnabled(context.mode);
  const body = checkoutSubscriptionSchema.parse(rawBody);
  const holder = await resolveHolder(userId, { requireTwoFactor: false });
  await limit(`saas-checkout-refresh:${userId}`, 20);
  const subscription = await prisma.saasSubscription.findFirst({
    where: { id: body.subscriptionId, organizationId: holder.organizationId },
    select: { id: true },
  });
  if (!subscription) {
    throw new SaasBillingError(
      "SUBSCRIPTION_NOT_FOUND",
      "assinatura inexistente",
    );
  }
  const provider = getSaasBillingProvider(context.mode);
  if (!provider) throw new SaasBillingError("BILLING_DISABLED", "indisponível");
  const recheckBefore = new Date(
    context.now.getTime() - REFRESH_MIN_INTERVAL_MS,
  );
  const attempts = await prisma.saasPaymentAttempt.findMany({
    where: {
      subscriptionId: subscription.id,
      provider: provider.key,
      status: { in: ["initiated", "pending", "approved"] },
      // NOT sobre coluna nula descartaria a linha: nunca conferida entra.
      OR: [{ lastCheckedAt: null }, { lastCheckedAt: { lt: recheckBefore } }],
    },
    select: { id: true },
    take: 5,
  });
  if (attempts.length > 0) {
    await reconcileAttempts(prisma, {
      provider,
      now: context.now,
      mode: context.mode,
      onlyAttemptIds: attempts.map((a) => a.id),
    });
  }
  const fresh = await prisma.saasSubscription.findFirstOrThrow({
    where: { id: subscription.id, organizationId: holder.organizationId },
    include: withProductAndCharges,
  });
  return { subscription: subscriptionView(fresh) };
}

// ---------------------------------------------------------------------------
// Pedido de estorno pelo titular (Feature-022.7)
// ---------------------------------------------------------------------------

/**
 * O titular pede o estorno de uma cobrança da PRÓPRIA organização (vem da
 * sessão, nunca do corpo). Quem decide e executa é o Master. Funciona em
 * qualquer modo ligado: o pedido é só um registro.
 */
export async function requestRefundAsHolder(
  userId: string,
  rawBody: unknown,
  context: BillingContext,
) {
  assertEnabled(context.mode);
  const body = holderRefundRequestSchema.parse(rawBody);
  const holder = await resolveHolder(userId, { requireTwoFactor: true });
  await limit(`saas-refund-request:${userId}`, 5);
  const created = await requestRefund(prisma, {
    actor: {
      kind: "holder",
      userId,
      organizationId: holder.organizationId,
    },
    chargeId: body.chargeId,
    reason: body.reason,
    idempotencyKey: body.idempotencyKey,
    now: context.now,
  });
  // Feature-035: aviso à equipe depois do commit, só no pedido novo.
  if (created.created) {
    await notifyRefundRequested(prisma, { refundRequestId: created.id });
  }
  return { ok: true as const, ...created };
}

// ---------------------------------------------------------------------------
// Simulação de pagamento (provedor falso; só modo simulated, fora de produção)
// ---------------------------------------------------------------------------

export async function simulatePayment(
  userId: string,
  rawBody: unknown,
  context: BillingContext,
) {
  assertEnabled(context.mode);
  const body = simulateRequestSchema.parse(rawBody);
  const holder = await resolveHolder(userId, { requireTwoFactor: true });
  await limit(`saas-simulate:${userId}`, 10);

  // A assinatura precisa ser da organização do titular; outra some como inexistente.
  const subscription = await prisma.saasSubscription.findFirst({
    where: { id: body.subscriptionId, organizationId: holder.organizationId },
    include: withProductAndCharges,
  });
  if (!subscription) {
    throw new SaasBillingError(
      "SUBSCRIPTION_NOT_FOUND",
      "assinatura inexistente",
    );
  }
  const charge = await prisma.saasCharge.findFirst({
    where: {
      subscriptionId: subscription.id,
      organizationId: holder.organizationId,
      status: "open",
    },
  });
  if (!charge) {
    return {
      outcome: "no_open_charge" as const,
      subscription: subscriptionView(subscription),
    };
  }

  const provider = getSaasBillingProvider(context.mode);
  if (!(provider instanceof FakeSaasBillingProvider)) {
    throw new SaasBillingError("BILLING_DISABLED", "indisponível");
  }
  const started = await startPayment(prisma, {
    subscriptionId: subscription.id,
    chargeId: charge.id,
    provider,
    now: context.now,
    mode: context.mode,
  });
  if (started.outcome === "provider_error") {
    throw new SaasBillingError("PROVIDER_ERROR", "provedor indisponível");
  }
  const attempt = await prisma.saasPaymentAttempt.findUniqueOrThrow({
    where: { id: started.attemptId },
  });
  if (body.result !== "pending") {
    // O provedor falso vive na memória do processo: recria a cobrança (mesma
    // chave, mesmo identificador) se o processo reiniciou depois da tentativa.
    await provider.createCharge({
      chargeId: charge.id,
      amountCents: attempt.amountCents,
      currency: "BRL",
      description: `Assinatura SaaS ${charge.id}`,
      idempotencyKey: attempt.idempotencyKey,
      expiresAt: charge.dueAt,
    });
    provider.setStatus(
      provider.externalIdFor(attempt.idempotencyKey),
      body.result,
    );
  }
  const reconciled = await reconcileAttempts(prisma, {
    provider,
    now: context.now,
    mode: context.mode,
    onlyAttemptIds: [attempt.id],
  });
  // Nunca anunciar o resultado se a aplicação falhou (a transação foi desfeita).
  if (reconciled.failures.length > 0) {
    throw new SaasBillingError(
      "PAYMENT_NOT_APPLIED",
      "o pagamento não foi aplicado; tente de novo",
    );
  }
  const fresh = await prisma.saasSubscription.findUniqueOrThrow({
    where: { id: subscription.id },
    include: withProductAndCharges,
  });
  return {
    outcome: body.result,
    subscription: subscriptionView(fresh),
    rights: await rightsSummary(holder, fresh, context.now),
  };
}

// ---------------------------------------------------------------------------
// Erros para a borda HTTP
// ---------------------------------------------------------------------------

const BILLING_STATUS: Partial<Record<SaasBillingError["code"], number>> = {
  BILLING_DISABLED: 404,
  SUBSCRIPTION_NOT_FOUND: 404,
  NOT_BOUND: 409,
  VERSION_NOT_PUBLISHED: 409,
  PRICING_ABSENT: 409,
  PRICE_NOT_AVAILABLE: 409,
  ALREADY_SUBSCRIBED: 409,
  IDEMPOTENCY_CONFLICT: 409,
  CHARGE_NOT_OPEN: 409,
  ADDON_UNKNOWN: 409,
  ADDON_INCOMPATIBLE: 409,
  ADDON_ALREADY_CONTRACTED: 409,
  ADDON_NOT_CONTRACTED: 409,
  ADDON_NOT_ON_SALE: 409,
  CHANGE_NOT_ALLOWED: 409,
  CHANGE_LOCKED: 409,
  CHANGE_ALREADY_SCHEDULED: 409,
  NO_CHANGE: 409,
  TRANSITION_BLOCKED: 409,
  TRANSITION_EXISTS: 409,
  TRANSITION_NOT_FOUND: 404,
  TRANSITION_NOT_LIVE: 409,
  TRANSITION_EXPIRED: 410,
  TRANSITION_STALE: 409,
  TRANSITION_INCOMPATIBLE: 409,
  TRANSITION_CONSENT_NOT_REQUIRED: 409,
  TRANSITION_FORBIDDEN: 403,
  TRANSITION_CHARGE_ISSUED: 409,
  PAYMENT_NOT_APPLIED: 502,
  QUOTE_MISMATCH: 409,
  COUPON_INVALID: 400,
  AGREEMENT_DATA_REQUIRED: 400,
  QUOTE_EXPIRED: 410,
  TERMS_NOT_ACCEPTED: 400,
  PROVIDER_ERROR: 502,
  CHARGE_NOT_FOUND: 404,
  REFUND_INVALID: 400,
  PAYMENT_METHOD_UNAVAILABLE: 400,
  NOT_TEST_ACCOUNT: 404,
  TEST_ACCOUNT_IN_LIVE: 404,
  SERVICE_UNKNOWN: 409,
  SERVICE_NOT_AVAILABLE: 409,
  EXEMPT: 409,
};

const UNAVAILABLE_OFFER = new Set<SaasBillingError["code"]>([
  "NOT_BOUND",
  "VERSION_NOT_PUBLISHED",
  "PRICING_ABSENT",
  "PRICE_NOT_AVAILABLE",
  "ADDON_UNKNOWN",
  "SERVICE_UNKNOWN",
]);

/** Resposta segura: mensagem curta e código, sem detalhe interno. */
export function describeBillingError(error: unknown): {
  status: number;
  body: { error: string; code: string; blockers?: string[] };
} | null {
  if (error instanceof HolderError) {
    return {
      status: error.status,
      body: { error: error.message, code: error.code },
    };
  }
  if (error instanceof ReceiptError) {
    // Feature-060: recibo de outra organização = 404, nunca 403.
    return {
      status: error.code === "NOT_FOUND" ? 404 : 409,
      body: { error: error.message, code: error.code },
    };
  }
  if (error instanceof SaasBillingError) {
    const status = BILLING_STATUS[error.code];
    if (status === undefined) return null;
    const message = UNAVAILABLE_OFFER.has(error.code)
      ? "Esta oferta não está disponível."
      : error.code === "BILLING_DISABLED"
        ? "Não encontrado."
        : error.message;
    const blockers = (
      error.details as { blockers?: { code: string }[] } | undefined
    )?.blockers;
    return {
      status,
      body: {
        error: message,
        code: error.code === "BILLING_DISABLED" ? "NOT_FOUND" : error.code,
        ...(blockers
          ? { blockers: blockers.map((blocker) => blocker.code) }
          : {}),
      },
    };
  }
  if (error instanceof SaasCatalogError) {
    const status =
      error.code === "RELEASE_FORBIDDEN"
        ? 403
        : error.code === "RELEASE_INVALID"
          ? 400
          : error.code === "NOT_FOUND"
            ? 404
            : error.code === "LIMITS_NOT_APPROVED"
              ? 409
              : null;
    if (status === null) return null;
    return { status, body: { error: error.message, code: error.code } };
  }
  return null;
}
