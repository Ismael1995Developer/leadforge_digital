import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { NotFoundError } from "@/lib/api-errors";
import { requireFinance, financeScope } from "@/lib/financeiro/authz";
import { listInvoiceReceipts } from "@/lib/financeiro/receipts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * GET /api/painel/financeiro/[id]/recebimentos — cada recebimento da fatura,
 * individualmente (parcelas manuais e do gateway). Mesmo escopo e mesma regra
 * de sensibilidade do lançamento: quem não vê a fatura não vê as parcelas.
 * Chave de agente é recusada (sem \`apiKey\`).
 */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const access = await requireFinance("read");
    const { id } = await params;
    const receipts = await listInvoiceReceipts(id, financeScope(access));
    if (!receipts) throw new NotFoundError("Lançamento não encontrado");
    return NextResponse.json({ receipts });
  } catch (error) {
    return handleApiError(error);
  }
}
