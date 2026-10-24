/**
 * POST /api/cron/ciclo-vida — aplica o ciclo de vida do cliente SaaS (teste,
 * aguardando pagamento, ativo, carência, somente leitura, suspenso,
 * cancelado) nos espaços com cobrança sincronizada (BILLING_SPACES). Gera a
 * cobrança do fim do teste, move o negócio no pipeline "Aquisição Digital",
 * bloqueia ao suspender e envia um e-mail por transição. Idempotente: rodar
 * de novo sem fato novo não muda nada. Mesmo padrão de proteção dos demais
 * crons (`x-cron-secret` = CRON_SECRET; 503 sem o segredo).
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { BILLING_SPACES } from "@backend/lib/cobranca";
import {
  runCustomerLifecycleCycle,
  type LifecycleCycleResult,
} from "@backend/lib/ciclo-vida/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const secret = process.env.CRON_SECRET;
    if (!secret) {
      return NextResponse.json(
        { error: "Ciclo de vida desativado: CRON_SECRET não configurado." },
        { status: 503 },
      );
    }
    const provided = req.headers.get("x-cron-secret");
    if (!provided || provided !== secret) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }

    const results: LifecycleCycleResult[] = [];
    for (const space of BILLING_SPACES) {
      results.push(await runCustomerLifecycleCycle(space));
    }
    const sum = (key: "transitioned" | "charges" | "emails" | "errors") =>
      results.reduce((total, r) => total + r[key], 0);

    return NextResponse.json({
      ok: true,
      transitioned: sum("transitioned"),
      charges: sum("charges"),
      emails: sum("emails"),
      errors: sum("errors"),
      results,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
