/**
 * POST /api/cron/fechamento-horas — fechamento mensal automático por horas:
 * para cada espaço com a opção ligada (Financeiro → Horas), cria no máximo UM
 * BillingRun por cliente com valor a cobrar no mês local anterior. Só com
 * "fechar e lançar" ligado ele também finaliza esse fechamento e lança a
 * conta a receber; senão para em DRAFT. Nunca envia e-mail. Idempotente:
 * rodar de novo no mesmo mês não duplica (ver `generateMonthlyDrafts`).
 *
 * Mesma proteção dos demais crons (`x-cron-secret` = CRON_SECRET; 503 sem o
 * segredo). Acionar pelo N8N no início do mês (ex.: dia 1, 06:00).
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { systemFinanceTenantId } from "@backend/lib/financeiro/tenant";
import { generateMonthlyDrafts } from "@backend/lib/faturamento-horas/repository";
import { SPACE_IDS } from "@backend/lib/spaces/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const secret = process.env.CRON_SECRET;
    if (!secret) {
      return NextResponse.json(
        { error: "Fechamento mensal desativado: CRON_SECRET não configurado." },
        { status: 503 },
      );
    }
    const provided = req.headers.get("x-cron-secret");
    if (!provided || provided !== secret) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }

    const tenantId = systemFinanceTenantId();
    const results = [];
    for (const space of SPACE_IDS) {
      results.push(await generateMonthlyDrafts({ tenantId, space }));
    }
    return NextResponse.json({ ok: true, results });
  } catch (error) {
    return handleApiError(error);
  }
}
