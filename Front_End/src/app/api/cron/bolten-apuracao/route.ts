/**
 * POST /api/cron/bolten-apuracao — fecha a competência ANTERIOR (mês civil, no
 * fuso da operação) da apuração do custo Bolten, em cada espaço (PR 4D.2).
 * Acionar no dia 1º de cada mês pelo N8N. Idempotente: rodar de novo refaz as
 * linhas ainda não conciliadas e nunca toca competência conciliada.
 *
 * Protegido por segredo: header `x-cron-secret` = CRON_SECRET; sem o segredo
 * configurado o endpoint fica desligado (503). Não chama a Bolten.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { closePreviousCompetence } from "@backend/lib/external-addons/bolten-cost-accrual-repository";
import { SPACE_IDS } from "@backend/lib/spaces/config";
import { systemFinanceTenantId } from "@backend/lib/financeiro/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const secret = process.env.CRON_SECRET;
    if (!secret) {
      return NextResponse.json(
        { error: "Apuração Bolten desativada: CRON_SECRET não configurado." },
        { status: 503 },
      );
    }
    const provided = req.headers.get("x-cron-secret");
    if (!provided || provided !== secret) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }

    const tenantId = systemFinanceTenantId();
    const results: Record<string, unknown> = {};
    for (const space of SPACE_IDS) {
      try {
        const result = await closePreviousCompetence({ tenantId, space });
        if (result.lines > 0 || result.skipped) results[space] = result;
      } catch (error) {
        results[space] = {
          error: error instanceof Error ? error.message : "falha",
        };
      }
    }
    return NextResponse.json({ ok: true, results });
  } catch (error) {
    return handleApiError(error);
  }
}
