/**
 * POST /api/cron/retencao — arquivamento automático de cards concluídos há mais
 * de 30 dias (gera relatório, envia por e-mail, salva em Arquivos e apaga do
 * banco). PÚBLICO de rede, mas protegido por segredo: exige o header
 * `x-cron-secret` igual a CRON_SECRET. Acionar pelo N8N (diário).
 *
 * Sem CRON_SECRET configurado o endpoint fica desligado (responde 503) para
 * nunca apagar nada sem proteção.
 *
 * O apagamento em si só acontece com `RETENTION_HARD_DELETE=on` (desligado por
 * padrão — ver `lib/retencao/repository.ts`). Desligado, responde 200 com
 * `enabled: false`: o agendador registra a execução e nada é tocado.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { runRetention } from "@backend/lib/retencao/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Pode demorar alguns segundos varrendo os espaços.
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const secret = process.env.CRON_SECRET;
    if (!secret) {
      return NextResponse.json(
        { error: "Retenção desativada: CRON_SECRET não configurado." },
        { status: 503 },
      );
    }
    const provided = req.headers.get("x-cron-secret");
    if (!provided || provided !== secret) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }

    const result = await runRetention();
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return handleApiError(error);
  }
}
