/**
 * POST /api/cron/comercial-expiracao — rotina de expiração do fluxo comercial:
 * fecha propostas cuja validade (7 dias) venceu sem aceite e cancela contratos
 * que passaram das 48h sem assinatura, cancelando as cobranças pendentes
 * junto. Ver Back_end/src/lib/comercial/expiracao.ts.
 *
 * Mesmo padrão de proteção dos demais crons (`x-cron-secret` = CRON_SECRET;
 * 503 sem o segredo). Acionar pelo N8N — de hora em hora, não diariamente: o
 * prazo de assinatura é contado em horas, e uma varredura diária deixaria um
 * contrato vencido aceitando assinatura (e liberando cobrança) por até um dia.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { runExpirationSweep } from "@backend/lib/comercial/expiracao";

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

    const result = await runExpirationSweep();
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return handleApiError(error);
  }
}
