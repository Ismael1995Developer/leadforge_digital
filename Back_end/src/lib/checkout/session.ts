/**
 * Leitura da sessão de checkout (PR 4E.4): token assinado → Deal de
 * Aquisição Digital + venda congelada. Somente leitura, sem efeito colateral.
 *
 * O valor exibido e cobrado é o `metadata.purchase.price` gravado por
 * `startAcquisition` (resolvido no servidor na intenção de compra) — nunca
 * algo vindo da URL ou do navegador. Token de outro pacote/negócio, negócio
 * perdido/excluído ou sem preço congelado devolve `null` (a página responde
 * 404 genérico, sem revelar o motivo).
 */

import { prisma } from "@backend/lib/prisma";
import { verifyCheckoutSession } from "./session-token";

const TENANT_ID = "leadforge";

export interface CheckoutSessionView {
  dealId: string;
  clientId: string;
  sitePackageId: string;
  packageName: string;
  /** Valor congelado da venda (BRL). */
  amount: number;
  pricePeriod: "MONTHLY" | "YEARLY" | "ONE_TIME";
  /** O negócio já foi ganho (1ª cobrança paga) — não há o que pagar. */
  alreadyActive: boolean;
  payerName: string | null;
}

interface PurchaseMetadata {
  price?: unknown;
  pricePeriod?: unknown;
  packageName?: unknown;
}

export async function loadCheckoutSession(
  token: string | null | undefined,
): Promise<CheckoutSessionView | null> {
  const claims = verifyCheckoutSession(token);
  if (!claims) return null;

  const deal = await prisma.deal.findFirst({
    where: {
      id: claims.dealId,
      tenantId: TENANT_ID,
      sitePackageId: claims.sitePackageId,
      deletedAt: null,
      stage: { not: "LOST" },
    },
    select: {
      id: true,
      clientId: true,
      stage: true,
      metadata: true,
      client: { select: { companyName: true, contactName: true } },
    },
  });
  if (!deal?.clientId) return null;

  const metadata =
    deal.metadata &&
    typeof deal.metadata === "object" &&
    !Array.isArray(deal.metadata)
      ? (deal.metadata as Record<string, unknown>)
      : {};
  const purchase = (metadata.purchase ?? {}) as PurchaseMetadata;
  const amount = Number(purchase.price);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const period = purchase.pricePeriod;
  const pricePeriod =
    period === "YEARLY" || period === "ONE_TIME" ? period : "MONTHLY";

  const pkg = await prisma.sitePackage.findFirst({
    where: { id: claims.sitePackageId, tenantId: TENANT_ID },
    select: { name: true },
  });
  const packageName =
    pkg?.name ??
    (typeof purchase.packageName === "string" ? purchase.packageName : null);
  if (!packageName) return null;

  return {
    dealId: deal.id,
    clientId: deal.clientId,
    sitePackageId: claims.sitePackageId,
    packageName,
    amount,
    pricePeriod,
    alreadyActive: deal.stage === "WON",
    payerName: deal.client?.contactName ?? deal.client?.companyName ?? null,
  };
}
