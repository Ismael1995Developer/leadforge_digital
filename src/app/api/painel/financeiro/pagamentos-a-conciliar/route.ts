import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { requireFinance } from "@/lib/financeiro/authz";
import { listPaymentsToReconcile } from "@/lib/pagamentos/reconcile";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET — pagamentos de fatura que pedem olhar humano: sem desfecho há muito
 * tempo, aprovados e não aplicados à fatura (tardios/divergentes) ou
 * estornados depois da baixa. Somente leitura, escopo do tenant e espaço da
 * sessão, sem dado do pagador. Chave de agente é recusada por requireFinance.
 */
export async function GET() {
  try {
    const access = await requireFinance("read");
    const items = await listPaymentsToReconcile({
      tenantId: access.tenantId,
      space: access.space.id,
    });
    return NextResponse.json({ items });
  } catch (error) {
    return handleApiError(error);
  }
}
