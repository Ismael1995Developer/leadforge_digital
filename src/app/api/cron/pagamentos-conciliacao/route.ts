/**
 * POST /api/cron/pagamentos-conciliacao — reconsulta no Mercado Pago os
 * pagamentos de fatura sem desfecho (webhook perdido/atrasado) e aplica o
 * resultado com as mesmas funções do webhook. DESLIGADO por padrão:
 * `PAYMENT_RECONCILIATION_ENABLED=true` é decisão explícita de produção.
 * Mesma proteção dos demais crons (`x-cron-secret` = CRON_SECRET; 503 sem o
 * segredo). Idempotente. Nunca desfaz uma baixa.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { gateway } from "@/lib/pagamentos";
import {
  paymentReconciliationEnabled,
  reconcileStaleInvoicePayments,
} from "@/lib/pagamentos/reconcile";
import { systemFinanceTenantId } from "@/lib/financeiro/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const secret = process.env.CRON_SECRET;
    if (!secret) {
      return NextResponse.json(
        { error: "Conciliação desativada: CRON_SECRET não configurado." },
        { status: 503 },
      );
    }
    const provided = req.headers.get("x-cron-secret");
    if (!provided || provided !== secret) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }
    if (!paymentReconciliationEnabled()) {
      return NextResponse.json({ ok: true, skipped: "disabled" });
    }
    const outcome = await reconcileStaleInvoicePayments(
      { getPayment: (id) => gateway.getPayment(id) },
      { tenantId: systemFinanceTenantId() },
    );
    return NextResponse.json({ ok: true, ...outcome });
  } catch (error) {
    return handleApiError(error);
  }
}
