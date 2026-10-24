/**
 * POST /api/cron/tickets-aprovacao-escalonamento — encaminha ao SEGUNDO
 * aprovador os pedidos que o principal não respondeu no prazo congelado na
 * emissão.
 *
 * Mesma proteção dos demais crons (`x-cron-secret` = CRON_SECRET; 503 sem o
 * segredo configurado, 401 com o segredo errado/ausente). A regra inteira
 * mora em `lib/tickets/escalation.ts`; aqui só a borda.
 *
 * `?dryRun=1` — SIMULAÇÃO: devolve o que seria encaminhado e não envia
 * e-mail, não emite token, não altera chamado. É como o cron se testa antes
 * de ser ativado (ver docs/tickets-escalonamento-ativacao.md). Exige o mesmo
 * segredo: não há caminho sem autenticação.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { runTicketApprovalEscalationSweep } from "@backend/lib/tickets/escalation";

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
    const result = await runTicketApprovalEscalationSweep({ dryRun });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return handleApiError(error);
  }
}
