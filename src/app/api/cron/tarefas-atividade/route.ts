/**
 * POST /api/cron/tarefas-atividade — duas varreduras no mesmo cron (Fase 9.2:
 * reaproveita o endpoint existente em vez de um cron paralelo):
 *
 * 1. Colaboradores em jornada sem atividade (Fase 10): dentro do horário
 *    configurado, fora de break, sem sessão HUMAN de cronômetro ativa há mais
 *    que a tolerância do Space. Ver src/lib/tarefas/activity-monitor.ts.
 * 2. Meta semanal (Fase 9.2): progresso abaixo do ritmo, dia útil sem hora
 *    registrada, fim da semana de trabalho com saldo, meta concluída/
 *    excedida. Só se aplica a quem tem `weeklyTargetMinutes` configurado. Ver
 *    src/lib/jornada/weeklyTargetMonitor.ts.
 *
 * Mesmo padrão de proteção dos demais crons (`x-cron-secret` = CRON_SECRET;
 * 503 sem o segredo configurado, 401 com o segredo errado/ausente). Acionar
 * periodicamente (ex.: a cada 5-15min) — a própria tolerância por Space (1) e
 * o dedupKey por período (2) evitam alarme repetido numa varredura mais
 * frequente.
 *
 * Nesta fase, "reminded"/"notificationsSent" só significam que a notificação
 * interna foi criada (Central de Notificações) — nenhum canal externo real
 * ainda (Telegram/e-mail/push ficam fora do escopo desta fase).
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { runActivityMonitorSweep } from "@/lib/tarefas/activity-monitor";
import { runWeeklyTargetMonitorSweep } from "@/lib/jornada/weeklyTargetMonitor";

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

    const activity = await runActivityMonitorSweep();
    const weeklyTarget = await runWeeklyTargetMonitorSweep();
    return NextResponse.json({ ok: true, activity, weeklyTarget });
  } catch (error) {
    return handleApiError(error);
  }
}
