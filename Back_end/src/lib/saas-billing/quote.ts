/**
 * Cotação versionada e consentimento (Feature-015.4).
 *
 * O servidor monta a cotação a partir do snapshot congelado da versão da
 * oferta vinculada à organização. O navegador devolve só o hash e a hora de
 * emissão; o servidor refaz a cotação e compara. O hash cobre organização,
 * produto, versão, pacote, ciclo, valor, moeda e versão dos termos: qualquer
 * mudança de preço, de versão ou de organização invalida o aceite.
 * A cotação não é um segredo, é uma prova de consistência: o valor da cobrança
 * nunca sai dela, sai sempre de `priceCharge` na criação.
 */

import { createHash, timingSafeEqual } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { parseOfferSnapshot } from "../saas-catalog/publication";
import type { AuthorizedOrganizationScope } from "../saas-catalog/scope";
import { assertNotExempt } from "./exemption-guard";
import { assertChargeConsistent, priceCharge } from "./pricing";
import { SAAS_RENEWAL_TERMS_VERSION } from "./renewal-terms";
import { SaasBillingError } from "./types";
import type { SubscribeInput } from "./validation";

export const QUOTE_TTL_MS = 15 * 60 * 1000;
/** Tolerância de relógio para uma emissão que parece estar no futuro. */
const CLOCK_SKEW_MS = 60 * 1000;
/**
 * Termos de teste interno + o quadro de renovação (048.3, regra 12b). Não é texto
 * comercial nem jurídico publicado. A versão do quadro faz parte desta string, que
 * já entra no hash da cotação e no consentimento: mudar o quadro invalida o aceite.
 */
export const SUBSCRIPTION_TERMS_VERSION = `internal-test-2026-11+${SAAS_RENEWAL_TERMS_VERSION}`;

export interface Quote {
  organizationId: string;
  productKey: SubscribeInput["productKey"];
  productId: string;
  offerVersionId: string;
  packageCode: SubscribeInput["packageCode"];
  billingCycle: SubscribeInput["billingCycle"];
  amountCents: number;
  currency: "BRL";
  termsVersion: string;
  issuedAt: string;
  expiresAt: string;
}

export function quoteHash(quote: Quote): string {
  // Ordem fixa: o hash não depende da ordem das chaves.
  const canonical = JSON.stringify([
    quote.organizationId,
    quote.productKey,
    quote.productId,
    quote.offerVersionId,
    quote.packageCode,
    quote.billingCycle,
    quote.amountCents,
    quote.currency,
    quote.termsVersion,
    quote.issuedAt,
  ]);
  return createHash("sha256")
    .update(`saas-quote:v1:${canonical}`)
    .digest("hex");
}

export async function buildQuote(
  db: Pick<PrismaClient, "saasOrganizationProduct" | "saasPackageAssignment">,
  scope: AuthorizedOrganizationScope,
  request: SubscribeInput,
  issuedAt: Date,
): Promise<{ quote: Quote; hash: string }> {
  await assertNotExempt(db, {
    organizationId: scope.organizationId,
    product: { key: request.productKey },
    now: issuedAt,
  });
  const binding = await db.saasOrganizationProduct.findFirst({
    where: {
      organizationId: scope.organizationId,
      product: { key: request.productKey },
    },
    include: { offerVersion: true },
  });
  if (!binding) {
    throw new SaasBillingError("NOT_BOUND", "organização sem este produto");
  }
  const version = binding.offerVersion;
  if (!version.limitsApproved || !version.publishedAt) {
    throw new SaasBillingError(
      "VERSION_NOT_PUBLISHED",
      "a versão da oferta não está publicada",
    );
  }
  const priced = priceCharge(
    parseOfferSnapshot(version.snapshot),
    request.packageCode,
    request.billingCycle,
  );
  assertChargeConsistent(priced);
  const quote: Quote = {
    organizationId: scope.organizationId,
    productKey: request.productKey,
    productId: binding.productId,
    offerVersionId: version.id,
    packageCode: request.packageCode,
    billingCycle: request.billingCycle,
    amountCents: priced.amountCents,
    currency: priced.currency,
    termsVersion: SUBSCRIPTION_TERMS_VERSION,
    issuedAt: issuedAt.toISOString(),
    expiresAt: new Date(issuedAt.getTime() + QUOTE_TTL_MS).toISOString(),
  };
  return { quote, hash: quoteHash(quote) };
}

function sameHash(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Confere a cotação apresentada. Recusa vencida (ou do futuro) e qualquer
 * hash que não seja o da cotação que o servidor refaz agora.
 */
export async function verifyPresentedQuote(
  db: Pick<PrismaClient, "saasOrganizationProduct" | "saasPackageAssignment">,
  scope: AuthorizedOrganizationScope,
  request: SubscribeInput,
  presented: { hash: string; issuedAt: string },
  now: Date,
): Promise<Quote> {
  const issued = new Date(presented.issuedAt);
  if (Number.isNaN(issued.getTime())) {
    throw new SaasBillingError("QUOTE_MISMATCH", "cotação não confere");
  }
  const age = now.getTime() - issued.getTime();
  if (age > QUOTE_TTL_MS || age < -CLOCK_SKEW_MS) {
    throw new SaasBillingError("QUOTE_EXPIRED", "a cotação venceu");
  }
  const { quote, hash } = await buildQuote(db, scope, request, issued);
  if (!sameHash(hash, presented.hash)) {
    throw new SaasBillingError("QUOTE_MISMATCH", "cotação não confere");
  }
  return quote;
}
