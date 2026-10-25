/**
 * Recebimentos individuais de uma fatura (M9) — leitura.
 *
 * A fatura é carregada por `getInvoice`, que já aplica tenant, espaço e a
 * regra de sensibilidade (folha, terceiros, distribuição): sem acesso à
 * fatura, nenhuma parcela. Os valores NÃO vão para a trilha genérica.
 */

import { prisma } from "@/lib/prisma";
import { getInvoice } from "./repository";
import type { FinanceScope } from "./types";

export interface InvoiceReceiptDTO {
  id: string;
  amountCents: number;
  paidAt: string;
  method: string | null;
  source: "MANUAL" | "GATEWAY";
  createdAt: string;
}

export async function listInvoiceReceipts(
  invoiceId: string,
  scope: FinanceScope,
): Promise<InvoiceReceiptDTO[] | null> {
  const invoice = await getInvoice(invoiceId, scope);
  if (!invoice) return null;
  const rows = await prisma.invoiceReceipt.findMany({
    where: { invoiceId, tenantId: scope.tenantId },
    orderBy: [{ paidAt: "asc" }, { createdAt: "asc" }],
  });
  return rows.map((r) => ({
    id: r.id,
    amountCents: r.amountCents,
    paidAt: r.paidAt.toISOString(),
    method: r.method,
    source: r.source,
    createdAt: r.createdAt.toISOString(),
  }));
}
