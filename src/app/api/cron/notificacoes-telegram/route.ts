/**
 * POST /api/cron/notificacoes-telegram — entrega pelo Telegram (bot nativo)
 * dos avisos de ausência de atividade da Central de Notificações. Ver
 * Back_end/src/lib/notificacoes/telegramDispatch.ts.
 *
 * Rota SEPARADA de `/api/cron/notificacoes-email` de propósito: cada canal
 * tem o seu ciclo, a sua trava no agendador e o seu orçamento de tempo — uma
 * Bot API lenta nunca atrasa o e-mail, e vice-versa. Mesma proteção dos
 * demais crons (`x-cron-secret` = CRON_SECRET; 503 sem o segredo
 * configurado, 401 com o segredo errado/ausente).
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { runTelegramDispatchSweep } from "@backend/lib/notificacoes/telegramDispatch";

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

    const result = await runTelegramDispatchSweep();
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return handleApiError(error);
  }
}
