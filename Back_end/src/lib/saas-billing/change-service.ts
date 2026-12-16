/**
 * APIs do titular para mudar de plano e de complementos (Feature-015.5), em
 * modo SIMULADO. Reutiliza os guardas da 015.4: titular com e-mail verificado
 * e 2FA (`resolveHolder`), modo simulado fora de produção, limite por usuário,
 * idempotência por operação e cotação com hash refeita no servidor.
 *
 * A organização vem do titular autenticado. A assinatura citada precisa ser
 * dela; a de outra organização responde como inexistente. Preço, desconto,
 * moeda e organização enviados pelo navegador são recusados.
 */

import { createHash, timingSafeEqual } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { consumeSharedRateLimit } from "../rate-limit-store";
import { parseOfferSnapshot } from "../saas-catalog/publication";
import {
  cancelPlanChange,
  findRecordedChange,
  liveAddonUnits,
  scheduleAddon,
  scheduleAddonRemoval,
  schedulePlanChange,
} from "./changes";
import { HolderError, resolveHolder } from "./holder";
import { settleDueTransition } from "./version-apply";
import { assertCompatibleWithLiveTransition } from "./version-transition";
import { effectiveSaasBillingMode, type SaasBillingMode } from "./mode";
import {
  assertAddonOnSale,
  priceAddonLine,
  priceCharge,
  priceChargeWithAddons,
  prorateAddonCents,
} from "./pricing";
import { QUOTE_TTL_MS, SUBSCRIPTION_TERMS_VERSION } from "./quote";
import {
  PRICED_PACKAGE_CODES,
  SaasBillingError,
  type SaasPricedPackageCode,
} from "./types";

function isPackageCode(value: string): value is SaasPricedPackageCode {
  return (PRICED_PACKAGE_CODES as readonly string[]).includes(value);
}
import {
  changeQuoteQuerySchema,
  changeRequestSchema,
  idempotencyKeySchema,
} from "./validation";
import { saasTransaction } from "./transaction";

interface Context {
  now: Date;
  mode?: SaasBillingMode;
}

const CLOCK_SKEW_MS = 60 * 1000;

export function assertEnabled(
  mode: SaasBillingMode | undefined,
  env?: Readonly<Record<string, string | undefined>>,
): void {
  if (effectiveSaasBillingMode(mode, env) === "off") {
    throw new SaasBillingError("BILLING_DISABLED", "indisponível");
  }
}

export async function limit(key: string, max: number): Promise<void> {
  const result = await consumeSharedRateLimit(key, max, 60_000);
  if (!result.ok) {
    throw new HolderError(
      "RATE_LIMITED",
      "Muitas tentativas. Tente novamente mais tarde.",
    );
  }
}

// ---------------------------------------------------------------------------
// Cotação da mudança
// ---------------------------------------------------------------------------

export interface ChangeQuote {
  organizationId: string;
  productId: string;
  offerVersionId: string;
  subscriptionId: string;
  action: "plan_change" | "addon_add";
  target: string;
  fromPackage: SaasPricedPackageCode;
  /** Primeiro dia do período em que a mudança passa a valer. */
  effectivePeriodStart: string;
  /** Preço do destino (pacote ou complemento) no ciclo da assinatura. */
  lineAmountCents: number;
  /** Total previsto da próxima cobrança, já com a mudança. */
  nextRenewalCents: number;
  /**
   * 042.3b (só extra): `immediate` = vale já, com a parte proporcional
   * `immediateCents` paga agora à parte; `renewal` = só na próxima renovação.
   */
  activation: "immediate" | "renewal";
  immediateCents: number | null;
  currency: "BRL";
  termsVersion: string;
  issuedAt: string;
  expiresAt: string;
}

export function changeQuoteHash(quote: ChangeQuote): string {
  const canonical = JSON.stringify([
    quote.organizationId,
    quote.productId,
    quote.offerVersionId,
    quote.subscriptionId,
    quote.action,
    quote.target,
    quote.fromPackage,
    quote.effectivePeriodStart,
    quote.lineAmountCents,
    quote.nextRenewalCents,
    quote.activation,
    quote.immediateCents,
    quote.currency,
    quote.termsVersion,
    quote.issuedAt,
  ]);
  // v2 (042.3b): a ativação e a parte proporcional entram no que foi aceito.
  return createHash("sha256")
    .update(`saas-change-quote:v2:${canonical}`)
    .digest("hex");
}

async function buildChangeQuote(
  db: Pick<
    PrismaClient,
    | "saasSubscription"
    | "saasSubscriptionAddon"
    | "saasCharge"
    | "saasVersionTransition"
  >,
  organizationId: string,
  query: {
    subscriptionId: string;
    action: ChangeQuote["action"];
    target: string;
  },
  issuedAt: Date,
): Promise<{ quote: ChangeQuote; hash: string }> {
  const sub = await db.saasSubscription.findFirst({
    where: { id: query.subscriptionId, organizationId },
    include: { offerVersion: true },
  });
  if (!sub) {
    throw new SaasBillingError(
      "SUBSCRIPTION_NOT_FOUND",
      "assinatura inexistente",
    );
  }
  if (sub.status !== "active" || !sub.currentPeriodEnd) {
    throw new SaasBillingError(
      "CHANGE_NOT_ALLOWED",
      "só uma assinatura ativa e paga pode mudar de plano ou de complemento",
    );
  }
  if (issuedAt.getTime() >= sub.currentPeriodEnd.getTime()) {
    throw new SaasBillingError(
      "CHANGE_NOT_ALLOWED",
      "o período pago terminou; regularize o pagamento antes de mudar",
    );
  }
  if (
    (await db.saasVersionTransition.count({
      where: {
        subscriptionId: sub.id,
        status: "scheduled",
        chargeId: { not: null },
      },
    })) > 0
  ) {
    throw new SaasBillingError(
      "CHANGE_LOCKED",
      "há uma troca de versão em andamento; a mudança só pode ser pedida depois dela",
    );
  }
  if (
    (await db.saasCharge.count({
      where: { subscriptionId: sub.id, status: "open" },
    })) > 0
  ) {
    throw new SaasBillingError(
      "CHANGE_LOCKED",
      "a renovação já foi cobrada; a mudança só pode ser pedida depois do pagamento",
    );
  }
  const snapshot = parseOfferSnapshot(sub.offerVersion.snapshot);
  // Transição de versão pendente: o destino também precisa comportar a mudança.
  await assertCompatibleWithLiveTransition(db as PrismaClient, {
    organizationId,
    productId: sub.productId,
    billingCycle: sub.billingCycle,
    packageCode:
      query.action === "plan_change" && isPackageCode(query.target)
        ? query.target
        : (sub.pendingPackageCode ?? sub.packageCode),
    addonKey: query.action === "addon_add" ? query.target : undefined,
    now: issuedAt,
  });
  const charged = (
    await db.saasSubscriptionAddon.findMany({
      where: {
        subscriptionId: sub.id,
        status: { in: ["scheduled", "active"] },
      },
      select: { addonKey: true },
    })
  ).map((row) => row.addonKey);

  let line: number;
  let next: number;
  let immediateCents: number | null = null;
  if (query.action === "plan_change") {
    if (!isPackageCode(query.target)) {
      throw new SaasBillingError("PRICE_NOT_AVAILABLE", "plano inexistente");
    }
    if (query.target === sub.packageCode) {
      throw new SaasBillingError("NO_CHANGE", "o plano pedido já é o vigente");
    }
    line = priceCharge(snapshot, query.target, sub.billingCycle).amountCents;
    // Lança ADDON_INCOMPATIBLE se algum complemento não couber no destino.
    next = priceChargeWithAddons(
      snapshot,
      query.target,
      sub.billingCycle,
      charged,
    ).amountCents;
  } else {
    // Bug-037: complemento já no máximo é recusado aqui também, antes do hash
    // (na corrida, o 1º clique já gravou e a renovação mudou).
    await liveAddonUnits(db, {
      organizationId,
      productId: sub.productId,
      addonKey: query.target,
      maxUnits: snapshot.pricing?.addons?.[query.target]?.maxUnits ?? 1,
    });
    const effective = sub.pendingPackageCode ?? sub.packageCode;
    assertAddonOnSale(snapshot, query.target);
    line = priceAddonLine(
      snapshot,
      query.target,
      effective,
      sub.billingCycle,
    ).amountCents;
    next = priceChargeWithAddons(snapshot, effective, sub.billingCycle, [
      ...charged,
      query.target,
    ]).amountCents;
    // 042.3b: vale já, pagando a parte proporcional do período vigente, se o
    // extra for de cobrança imediata (opção do Master), couber no pacote
    // VIGENTE e o valor passar do mínimo.
    if (
      sub.currentPeriodStart &&
      snapshot.pricing?.addons?.[query.target]?.immediate === true
    ) {
      let currentLine: number | null = null;
      try {
        currentLine = priceAddonLine(
          snapshot,
          query.target,
          sub.packageCode,
          sub.billingCycle,
        ).amountCents;
      } catch (error) {
        if (!(error instanceof SaasBillingError)) throw error;
      }
      immediateCents =
        currentLine === null
          ? null
          : prorateAddonCents({
              unitCents: currentLine,
              periodStart: sub.currentPeriodStart,
              periodEnd: sub.currentPeriodEnd,
              now: issuedAt,
            });
    }
  }
  const quote: ChangeQuote = {
    organizationId,
    productId: sub.productId,
    offerVersionId: sub.offerVersionId,
    subscriptionId: sub.id,
    action: query.action,
    target: query.target,
    fromPackage: sub.packageCode,
    effectivePeriodStart: sub.currentPeriodEnd.toISOString(),
    lineAmountCents: line,
    nextRenewalCents: next,
    activation: immediateCents === null ? "renewal" : "immediate",
    immediateCents,
    currency: "BRL",
    termsVersion: SUBSCRIPTION_TERMS_VERSION,
    issuedAt: issuedAt.toISOString(),
    expiresAt: new Date(issuedAt.getTime() + QUOTE_TTL_MS).toISOString(),
  };
  return { quote, hash: changeQuoteHash(quote) };
}

function sameHash(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function getChangeQuote(
  userId: string,
  rawQuery: unknown,
  context: Context,
) {
  assertEnabled(context.mode);
  const query = changeQuoteQuerySchema.parse(rawQuery);
  const holder = await resolveHolder(userId, { requireTwoFactor: false });
  await limit(`saas-change-quote:${userId}`, 30);
  await settleDueTransition(prisma, {
    subscriptionId: query.subscriptionId,
    organizationId: holder.organizationId,
    now: context.now,
    source: "customer",
  });
  const { quote, hash } = await buildChangeQuote(
    prisma,
    holder.organizationId,
    query,
    context.now,
  );
  return {
    quote: {
      subscriptionId: quote.subscriptionId,
      action: quote.action,
      target: quote.target,
      fromPackage: quote.fromPackage,
      effectivePeriodStart: quote.effectivePeriodStart,
      lineAmountCents: quote.lineAmountCents,
      nextRenewalCents: quote.nextRenewalCents,
      activation: quote.activation,
      immediateCents: quote.immediateCents,
      currency: quote.currency,
      termsVersion: quote.termsVersion,
      issuedAt: quote.issuedAt,
      expiresAt: quote.expiresAt,
    },
    quoteHash: hash,
  };
}

async function verifyChangeQuote(
  organizationId: string,
  query: {
    subscriptionId: string;
    action: ChangeQuote["action"];
    target: string;
  },
  presented: { hash: string; issuedAt: string },
  now: Date,
): Promise<ChangeQuote> {
  const issued = new Date(presented.issuedAt);
  if (Number.isNaN(issued.getTime())) {
    throw new SaasBillingError("QUOTE_MISMATCH", "cotação não confere");
  }
  const age = now.getTime() - issued.getTime();
  if (age > QUOTE_TTL_MS || age < -CLOCK_SKEW_MS) {
    throw new SaasBillingError("QUOTE_EXPIRED", "a cotação venceu");
  }
  const { quote, hash } = await buildChangeQuote(
    prisma,
    organizationId,
    query,
    issued,
  );
  if (!sameHash(hash, presented.hash)) {
    throw new SaasBillingError("QUOTE_MISMATCH", "cotação não confere");
  }
  return quote;
}

// ---------------------------------------------------------------------------
// Pedidos
// ---------------------------------------------------------------------------

export async function requestChange(
  userId: string,
  input: { body: unknown; idempotencyKey: unknown },
  context: Context,
) {
  assertEnabled(context.mode);
  const body = changeRequestSchema.parse(input.body);
  const requestKey = idempotencyKeySchema.parse(input.idempotencyKey);
  const holder = await resolveHolder(userId, { requireTwoFactor: true });
  await limit(`saas-change:${userId}`, 10);
  await settleDueTransition(prisma, {
    subscriptionId: body.subscriptionId,
    organizationId: holder.organizationId,
    now: context.now,
    source: "customer",
  });

  const base = {
    subscriptionId: body.subscriptionId,
    organizationId: holder.organizationId,
    actorUserId: holder.userId,
    requestKey,
    now: context.now,
  };

  // Pedido já registrado com esta chave: devolve o resultado original, sem
  // validar cotação nem escrever. Payload diferente com a mesma chave é conflito.
  const recorded = await findRecordedChange(
    prisma,
    base,
    body.action === "plan_change"
      ? "plan"
      : body.action === "plan_change_cancel"
        ? "plan-cancel"
        : body.action === "addon_add"
          ? "addon-add"
          : "addon-remove",
    body.action === "plan_change"
      ? body.toPackage
      : body.action === "plan_change_cancel"
        ? "-"
        : body.addonKey,
  );
  if (recorded) {
    if ("quote" in body && recorded.consentQuoteHash !== body.quote.hash) {
      throw new SaasBillingError(
        "IDEMPOTENCY_CONFLICT",
        "a mesma chave foi usada com outro pedido",
      );
    }
    return {
      action: body.action,
      created: false,
      changeId: recorded.id,
      effectivePeriodStart: recorded.effectivePeriodStart.toISOString(),
      // 042.3b: o mesmo pedido proporcional da primeira resposta.
      paymentOrderId:
        body.action === "addon_add"
          ? ((
              await prisma.saasSubscriptionAddon.findFirst({
                where: { changeId: recorded.id },
                select: { prorationOrder: { select: { id: true } } },
              })
            )?.prorationOrder?.id ?? null)
          : null,
    };
  }

  if (body.action === "plan_change_cancel") {
    const result = await saasTransaction(prisma, (tx) =>
      cancelPlanChange(tx, base),
    );
    return { action: body.action, ...result };
  }
  if (body.action === "addon_remove") {
    const result = await saasTransaction(prisma, (tx) =>
      scheduleAddonRemoval(tx, { ...base, addonKey: body.addonKey }),
    );
    return { action: body.action, ...result };
  }

  // Mudanças que alteram preço: termos vigentes e cotação refeita no servidor.
  if (body.consent.termsVersion !== SUBSCRIPTION_TERMS_VERSION) {
    throw new SaasBillingError(
      "TERMS_NOT_ACCEPTED",
      "os termos aceitos não são os vigentes",
    );
  }
  const target = body.action === "plan_change" ? body.toPackage : body.addonKey;
  const quote = await verifyChangeQuote(
    holder.organizationId,
    { subscriptionId: body.subscriptionId, action: body.action, target },
    { hash: body.quote.hash, issuedAt: body.quote.issuedAt },
    context.now,
  );
  const commercial = {
    ...base,
    consentQuoteHash: body.quote.hash,
    consentMeta: {
      termsVersion: body.consent.termsVersion,
      quoteIssuedAt: quote.issuedAt,
      lineAmountCents: String(quote.lineAmountCents),
      nextRenewalCents: String(quote.nextRenewalCents),
      activation: quote.activation,
      ...(quote.immediateCents === null
        ? {}
        : { immediateCents: String(quote.immediateCents) }),
    },
  };
  const result = await saasTransaction(prisma, (tx) =>
    body.action === "plan_change"
      ? schedulePlanChange(tx, { ...commercial, toPackage: body.toPackage })
      : scheduleAddon(tx, {
          ...commercial,
          addonKey: body.addonKey,
          immediateCents: quote.immediateCents,
        }),
  );
  return {
    action: body.action,
    ...result,
    effectivePeriodStart: quote.effectivePeriodStart,
  };
}
