/**
 * POST /api/cron/postiz-dispatch — executor dos jobs POSTIZ agendados.
 * Complementa o claim do n8n em vez de competir com ele: o n8n exclui por SQL
 * os clientes com opt-in POSTIZ, e esta rotina pega exatamente esses. As duas
 * filas são disjuntas por construção, então nunca há dois executores no mesmo
 * job (ver postiz-scheduler.ts).
 *
 * Mesmo padrão de proteção dos demais crons (`x-cron-secret` = CRON_SECRET;
 * 503 sem o segredo). Acionar a cada poucos minutos. O dispatcher só
 * seleciona e delega — o envio, as barreiras de idempotência e a classificação
 * de erro ficam em `publishPostizTextNow`.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { dispatchDuePostizJobs } from "@backend/lib/social-publications/postiz-scheduler";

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

    return NextResponse.json({ ok: true, ...(await dispatchDuePostizJobs()) });
  } catch (error) {
    return handleApiError(error);
  }
}
