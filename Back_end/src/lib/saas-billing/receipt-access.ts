/**
 * Acesso aos recibos (Feature-060.3): lista e PDF para o titular da própria
 * organização e para o Master. A organização do titular vem da sessão, nunca
 * da URL ou do corpo; cobrança de outra organização responde "não encontrado"
 * (nunca "proibido"), para não confirmar que o id existe.
 */

import { prisma } from "@backend/lib/prisma";
import { loadPackageLabels } from "../saas-catalog/package-labels";
import { resolveHolder } from "./holder";
import {
  ensureReceipt,
  receiptStatusOf,
  ReceiptError,
  renderStoredReceiptPdf,
  type ReceiptStatus,
} from "./receipt";
import { limit } from "./self-service";

const PAID_ONCE = [
  "paid",
  "refunded",
  "partially_refunded",
  "charged_back",
] as const;

export interface ReceiptListItem {
  chargeId: string;
  paidAt: string;
  amountCents: number;
  planLabel: string;
  cycle: "monthly" | "yearly";
  periodStart: string;
  periodEnd: string;
  status: ReceiptStatus;
  /** Nulo até o primeiro download (pagamentos antigos emitem sob demanda). */
  receiptNumber: string | null;
}

/** Pagamentos confirmados da organização do titular, do mais novo ao mais antigo. */
export async function listReceiptsForHolder(
  userId: string,
  productKey: string,
): Promise<ReceiptListItem[]> {
  const holder = await resolveHolder(userId, { requireTwoFactor: false });
  return listForOrganization(holder.organizationId, productKey);
}

/** Mesma lista, para o Master olhando uma organização. */
export async function listReceiptsForOrganization(
  organizationId: string,
  productKey?: string,
): Promise<ReceiptListItem[]> {
  return listForOrganization(organizationId, productKey);
}

async function listForOrganization(
  organizationId: string,
  productKey?: string,
): Promise<ReceiptListItem[]> {
  const charges = await prisma.saasCharge.findMany({
    where: {
      organizationId,
      status: { in: [...PAID_ONCE] },
      paidAt: { not: null },
      ...(productKey ? { subscription: { product: { key: productKey } } } : {}),
    },
    orderBy: { paidAt: "desc" },
    take: 60,
    select: {
      id: true,
      paidAt: true,
      amountCents: true,
      status: true,
      packageCode: true,
      billingCycle: true,
      periodStart: true,
      periodEnd: true,
      receipt: { select: { number: true } },
    },
  });
  if (charges.length === 0) return [];
  const [labels, refunds] = await Promise.all([
    loadPackageLabels(prisma),
    prisma.saasRefundRequest.groupBy({
      by: ["chargeId"],
      where: {
        chargeId: { in: charges.map((c) => c.id) },
        status: "confirmed",
        confirmedCents: { not: null },
      },
      _sum: { confirmedCents: true },
    }),
  ]);
  const refunded = new Map(
    refunds.map((r) => [r.chargeId, r._sum.confirmedCents ?? 0]),
  );
  return charges.map((c) => ({
    chargeId: c.id,
    paidAt: c.paidAt!.toISOString(),
    amountCents: c.amountCents,
    planLabel: labels[c.packageCode] ?? c.packageCode,
    cycle: c.billingCycle,
    periodStart: c.periodStart.toISOString(),
    periodEnd: c.periodEnd.toISOString(),
    status: receiptStatusOf({
      chargeStatus: c.status,
      amountCents: c.amountCents,
      refundedCents: refunded.get(c.id) ?? 0,
    }),
    receiptNumber: c.receipt?.number ?? null,
  }));
}

export interface ReceiptFile {
  fileName: string;
  bytes: Uint8Array;
}

async function pdfOf(
  organizationId: string,
  chargeId: string,
): Promise<ReceiptFile> {
  // A cobrança precisa ser DESTA organização; senão, "não encontrado".
  const charge = await prisma.saasCharge.findFirst({
    where: { id: chargeId, organizationId },
    select: { id: true },
  });
  if (!charge) throw new ReceiptError("NOT_FOUND", "Recibo não encontrado.");
  const receipt = await ensureReceipt(prisma, charge.id);
  const bytes = await renderStoredReceiptPdf(prisma, receipt);
  return { fileName: `${receipt.number}.pdf`, bytes };
}

export async function getReceiptPdfForHolder(
  userId: string,
  chargeId: string,
): Promise<ReceiptFile> {
  const holder = await resolveHolder(userId, { requireTwoFactor: false });
  await limit(`saas-receipt:${userId}`, 30);
  return pdfOf(holder.organizationId, chargeId);
}

export async function getReceiptPdfForMaster(
  organizationId: string,
  chargeId: string,
): Promise<ReceiptFile> {
  return pdfOf(organizationId, chargeId);
}
