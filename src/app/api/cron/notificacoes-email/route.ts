/**
 * POST /api/cron/notificacoes-email — escalada por e-mail da Central de
 * Notificações (Fase 13): notificações de ausência mais velhas que
 * `emailAfterMinutes` do Space, cuja ausência ainda é válida, ganham e-mail
 * pelo canal EMAIL. Ver Back_end/src/lib/notificacoes/emailDispatch.ts.
 *
 * Cron SEPARADO do `/api/cron/tarefas-atividade` de propósito (Regra 6 do
 * briefing): a persistência da Notification precisa continuar rápida, sem
 * esperar SMTP. Mesmo padrão de proteção dos demais crons (`x-cron-secret` =
 * CRON_SECRET; 503 sem o segredo configurado, 401 com o segredo errado/
 * ausente).
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { runEmailEscalationSweep } from "@backend/lib/notificacoes/emailDispatch";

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

    const result = await runEmailEscalationSweep();
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return handleApiError(error);
  }
}
