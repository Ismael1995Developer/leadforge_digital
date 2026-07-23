/**
 * POST /api/cron/cobrancas — ciclo diário de cobrança sincronizada. Para cada
 * espaço de negócio (BILLING_SPACES = marketing + solar): envia o link de
 * pagamento das faturas a receber cujo vencimento chegou e bloqueia clientes
 * com fatura vencida há mais de 15 dias. Mesmo padrão de proteção dos demais
 * crons (`x-cron-secret` = CRON_SECRET; 503 sem o segredo). Acionar pelo N8N
 * (diário).
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { runBillingCycle, BILLING_SPACES } from "@/lib/cobranca";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const secret = process.env.CRON_SECRET;
    if (!secret) {
      return NextResponse.json(
        { error: "Cobranças desativadas: CRON_SECRET não configurado." },
        { status: 503 },
      );
    }
    const provided = req.headers.get("x-cron-secret");
    if (!provided || provided !== secret) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }

    const results = [];
    let charged = 0;
    let blocked = 0;
    let expired = 0;
    for (const space of BILLING_SPACES) {
      const r = await runBillingCycle(space);
      results.push(r);
      charged += r.charged;
      blocked += r.blocked;
      expired += r.expired;
    }

    return NextResponse.json({ ok: true, charged, blocked, expired, results });
  } catch (error) {
    return handleApiError(error);
  }
}
