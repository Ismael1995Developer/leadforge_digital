/**
 * POST /api/cron/financeiro-recorrentes — avança as cobranças recorrentes do
 * Financeiro (Invoice.recurring) cujo ciclo já chegou, em TODOS os espaços
 * (sem cookie/sessão pra resolver "o espaço ativo", por isso itera SPACE_IDS
 * explicitamente). Mesma lógica do botão manual "Gerar recorrentes" — só
 * automatiza a chamada. Protegido por segredo: exige o header
 * `x-cron-secret` igual a CRON_SECRET (mesmo padrão de /api/cron/retencao e
 * /api/cron/wa-flows). Acionar pelo N8N (diário).
 *
 * Sem CRON_SECRET configurado o endpoint fica desligado (503).
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { generateRecurringInvoices } from "@backend/lib/financeiro/repository";
import { SPACE_IDS } from "@backend/lib/spaces/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Itera todos os espaços; cada um é rápido, mas soma pode levar alguns segundos.
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const secret = process.env.CRON_SECRET;
    if (!secret) {
      return NextResponse.json(
        {
          error:
            "Cobranças recorrentes desativadas: CRON_SECRET não configurado.",
        },
        { status: 503 },
      );
    }
    const provided = req.headers.get("x-cron-secret");
    if (!provided || provided !== secret) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }

    let created = 0;
    for (const space of SPACE_IDS) {
      created += await generateRecurringInvoices(undefined, space);
    }

    return NextResponse.json({ ok: true, created });
  } catch (error) {
    return handleApiError(error);
  }
}
