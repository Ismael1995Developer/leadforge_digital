/**
 * POST /api/cron/tarefas-atividade — varredura de colaboradores em jornada
 * sem atividade (Fase 10): dentro do horário configurado, fora de break, sem
 * sessão HUMAN de cronômetro ativa há mais que a tolerância do Space. Ver
 * src/lib/tarefas/activity-monitor.ts.
 *
 * Mesmo padrão de proteção dos demais crons (`x-cron-secret` = CRON_SECRET;
 * 503 sem o segredo configurado, 401 com o segredo errado/ausente). Acionar
 * periodicamente (ex.: a cada 5-15min) — a própria tolerância por Space evita
 * alarme falso numa varredura mais frequente.
 *
 * Nesta fase, "reminded" só significa que o evento `task.activity_missing`
 * foi preparado/registrado (estado anti-spam gravado) — nenhum canal real
 * ainda (Telegram/e-mail/push ficam pra próxima fase).
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { runActivityMonitorSweep } from "@/lib/tarefas/activity-monitor";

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

    const result = await runActivityMonitorSweep();
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return handleApiError(error);
  }
}
