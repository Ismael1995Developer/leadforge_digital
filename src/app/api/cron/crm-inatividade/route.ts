/**
 * POST /api/cron/crm-inatividade — varredura diária de negócios parados
 * (CRM Fase 6): dispara a automação "deal-idle" (n8n) pra cada negócio que o
 * Radar já sinalizaria no painel. Ver Back_end/src/lib/crm/idle-sweep.ts.
 *
 * Mesmo padrão de proteção dos demais crons (`x-cron-secret` = CRON_SECRET;
 * 503 sem o segredo). Acionar pelo N8N 1x/dia — os limiares são em dias, uma
 * varredura mais frequente só reenviaria o mesmo aviso sem necessidade.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { runDealIdleSweep } from "@backend/lib/crm/idle-sweep";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const secret = process.env.CRON_SECRET;
    if (!secret) {
      return NextResponse.json(
        { error: "Rotina desativada: CRON_SECRET não configurado." },
        { status: 503 },
      );
    }
    const provided = req.headers.get("x-cron-secret");
    if (!provided || provided !== secret) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }

    const result = await runDealIdleSweep();
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return handleApiError(error);
  }
}
