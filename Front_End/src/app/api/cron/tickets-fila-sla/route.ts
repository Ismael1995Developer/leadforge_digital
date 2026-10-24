/**
 * POST /api/cron/tickets-fila-sla — varredura da Fila e SLA (2C, etapa 8):
 * envia `QUEUE_ENTERED` dos adiados que chegaram à data, `EXECUTION_STARTED`
 * quando `Task.startedAt` é detectado, reenvia os dois com falha (até 3
 * tentativas) e avisa a equipe no sino quando um prazo fica em risco ou
 * vence.
 *
 * Mesma proteção dos demais crons (`x-cron-secret` = `CRON_SECRET`; 503 sem
 * o segredo configurado, 401 com o segredo errado/ausente). A regra inteira
 * mora em `lib/tickets/queue-sweep.ts`; aqui só a borda.
 *
 * `?dryRun=1` — SIMULAÇÃO: conta o que seria feito e não grava nem envia
 * nada. Exige o mesmo segredo: não há caminho sem autenticação.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { runTicketQueueSweep } from "@backend/lib/tickets/queue-sweep";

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

    const dryRun = req.nextUrl.searchParams.get("dryRun") === "1";
    const result = await runTicketQueueSweep({ dryRun });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return handleApiError(error);
  }
}
