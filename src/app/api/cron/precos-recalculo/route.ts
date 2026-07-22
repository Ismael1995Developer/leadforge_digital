/**
 * POST /api/cron/precos-recalculo — recalcula o preço de todos os serviços
 * ativos que usam o motor (horas padrão ou componentes), gravando nova versão
 * (§8-9) quando o preço mudar. Não afeta propostas/contratos já emitidos
 * (congelam seu próprio snapshot). Protegido por CRON_SECRET (mesmo padrão de
 * /api/cron/financeiro-recorrentes). Acionar pelo N8N (mensal, ou quando o
 * custo/hora variar).
 *
 * Sem CRON_SECRET configurado o endpoint fica desligado (503).
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { recalculateAllPrices } from "@/lib/precifica/versioning";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Itera todos os serviços; cada um roda a simulação completa.
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const secret = process.env.CRON_SECRET;
    if (!secret) {
      return NextResponse.json(
        {
          error: "Recálculo de preços desativado: CRON_SECRET não configurado.",
        },
        { status: 503 },
      );
    }
    const provided = req.headers.get("x-cron-secret");
    if (!provided || provided !== secret) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }

    const result = await recalculateAllPrices();
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return handleApiError(error);
  }
}
