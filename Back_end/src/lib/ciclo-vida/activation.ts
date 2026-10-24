/**
 * Ativação comercial da compra self-service (PR 4E.6).
 *
 * Chamada DEPOIS do commit do reconcile do ciclo de vida, quando o negócio
 * está ATIVO (nunca dentro do lock/transação do Deal: grava registros do
 * cliente e não pode segurar a trava do ciclo). Tudo é idempotente e
 * reexecutável a cada rodada do cron — é isso que repara uma falha anterior:
 *
 *  - `ContractedService` do pacote (idempotente por `paymentReference`);
 *  - cliente LEAD/NEGOTIATION → ACTIVE (barreira `updateMany`, só um vence);
 *  - evento `deal.client_activated` na trilha, uma vez.
 *
 * Só atua em negócios com `metadata.purchase` (a venda congelada por
 * `startAcquisition`/conversão). Negócio sem esse marco — teste legado, venda
 * de agência — passa batido, exatamente como antes. As boas-vindas ao
 * cliente são o e-mail `lifecycle.active` do próprio ciclo ("Pagamento
 * confirmado — acesso ativo", com o link da plataforma): `client.welcome`
 * NÃO é enviado aqui para não duplicar o aviso.
 *
 * O direito contratado (entitlement) é concedido no mesmo ponto (4E.7).
 */

import { prisma } from "@backend/lib/prisma";
import { createContractedService } from "@backend/lib/clientes/servicos-contratados";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import { isSpaceId } from "@backend/lib/spaces/config";
import { SITE_PACKAGE_CATEGORY_LABELS } from "@backend/lib/sitePackages/types";
import {
  endSitePackageEntitlements,
  grantSitePackageEntitlements,
} from "@backend/lib/external-addons/entitlements";

export type ActivationOutcome = "activated" | "already_active" | "skipped";

interface PurchaseMarker {
  packageName?: unknown;
  price?: unknown;
  pricePeriod?: unknown;
  addons?: unknown;
}

export async function ensureSelfServiceActivation(input: {
  tenantId: string;
  space: string;
  dealId: string;
}): Promise<ActivationOutcome> {
  const { tenantId, space, dealId } = input;
  if (!isSpaceId(space)) return "skipped";

  const deal = await prisma.deal.findFirst({
    where: { id: dealId, tenantId, space, deletedAt: null },
    select: {
      id: true,
      clientId: true,
      sitePackageId: true,
      metadata: true,
    },
  });
  if (!deal?.clientId || !deal.sitePackageId) return "skipped";

  const metadata =
    deal.metadata &&
    typeof deal.metadata === "object" &&
    !Array.isArray(deal.metadata)
      ? (deal.metadata as Record<string, unknown>)
      : {};
  const purchase = metadata.purchase as PurchaseMarker | undefined;
  if (!purchase || typeof purchase !== "object") return "skipped";

  // A 1ª cobrança PAGA do negócio: a do checkout ou a do fim do teste.
  const chargeEvents = await prisma.commercialFlowEvent.findMany({
    where: {
      tenantId,
      space,
      dealId,
      type: { in: ["checkout.invoice_created", "lifecycle.charge_created"] },
      invoiceId: { not: null },
    },
    select: { invoiceId: true },
  });
  const invoiceIds = chargeEvents
    .map((event) => event.invoiceId)
    .filter((id): id is string => id !== null);
  const paid = await prisma.invoice.findFirst({
    where: {
      tenantId,
      space,
      clientId: deal.clientId,
      type: "RECEIVABLE",
      status: "PAID",
      deletedAt: null,
      ...(invoiceIds.length > 0 ? { id: { in: invoiceIds } } : {}),
    },
    orderBy: { paidAt: "asc" },
    select: { id: true, paymentId: true, paidAt: true },
  });
  if (!paid) return "skipped";

  const pkg = await prisma.sitePackage.findFirst({
    where: { id: deal.sitePackageId, tenantId },
    select: { id: true, name: true, category: true, pricePeriod: true },
  });
  const packageName =
    pkg?.name ??
    (typeof purchase.packageName === "string" ? purchase.packageName : null);
  if (!packageName) return "skipped";
  const price = Number(purchase.price);
  const period =
    purchase.pricePeriod === "YEARLY" || purchase.pricePeriod === "ONE_TIME"
      ? purchase.pricePeriod
      : "MONTHLY";

  const before = await prisma.contractedService.findFirst({
    where: {
      clientId: deal.clientId,
      sitePackageId: deal.sitePackageId,
      deletedAt: null,
    },
    select: { id: true },
  });

  await createContractedService(
    {
      clientId: deal.clientId,
      sitePackageId: deal.sitePackageId,
      serviceId: deal.sitePackageId,
      serviceName: packageName,
      price: Number.isFinite(price) ? price : null,
      pricePeriod: period,
      // Idempotência: o Payment que liquidou (ou, na baixa manual, o negócio).
      paymentReference: paid.paymentId ?? `deal:${dealId}`,
      origin: pkg
        ? `Site > ${SITE_PACKAGE_CATEGORY_LABELS[pkg.category]} > ${pkg.name}`
        : `Site > ${packageName}`,
    },
    space,
  );

  // Direito contratado (4E.7): add-ons incluídos no pacote, sem contrato.
  const entitlement = await grantSitePackageEntitlements({
    tenantId,
    space,
    clientId: deal.clientId,
    sitePackageId: deal.sitePackageId,
    addons: purchase.addons,
    startedAt: paid.paidAt ?? new Date(),
  });
  if (entitlement.granted > 0) {
    await logCommercialEvent({
      tenantId,
      space,
      type: "acquisition.entitlement_granted",
      message: `Direito contratado concedido (${entitlement.granted} recurso(s)).`,
      dealId,
      invoiceId: paid.id,
      metadata: { sitePackageId: deal.sitePackageId },
    });
  }

  const activated = await prisma.client.updateMany({
    where: {
      id: deal.clientId,
      tenantId,
      status: { in: ["LEAD", "NEGOTIATION"] },
    },
    data: { status: "ACTIVE" },
  });
  if (activated.count > 0) {
    await logCommercialEvent({
      tenantId,
      space,
      type: "deal.client_activated",
      message: "Cliente ativado pelo pagamento confirmado (self-service).",
      dealId,
      invoiceId: paid.id,
    });
  }

  return before && activated.count === 0 && entitlement.granted === 0
    ? "already_active"
    : "activated";
}

/**
 * Cliente cancelado: encerra o direito da compra self-service (não apaga).
 * Chamada após o commit do reconcile quando o estado derivado é CANCELLED;
 * idempotente (só toca linhas ainda ativas).
 */
export async function endSelfServiceEntitlements(input: {
  tenantId: string;
  space: string;
  dealId: string;
}): Promise<number> {
  const deal = await prisma.deal.findFirst({
    where: {
      id: input.dealId,
      tenantId: input.tenantId,
      space: input.space,
      deletedAt: null,
    },
    select: { clientId: true, sitePackageId: true, metadata: true },
  });
  if (!deal?.clientId || !deal.sitePackageId) return 0;
  const metadata =
    deal.metadata &&
    typeof deal.metadata === "object" &&
    !Array.isArray(deal.metadata)
      ? (deal.metadata as Record<string, unknown>)
      : {};
  if (!metadata.purchase) return 0;
  return endSitePackageEntitlements({
    tenantId: input.tenantId,
    space: input.space,
    clientId: deal.clientId,
    sitePackageId: deal.sitePackageId,
  });
}
