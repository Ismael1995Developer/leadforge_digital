/**
 * POST /api/cron/tarefas-atividade — quatro varreduras no mesmo cron
 * (reaproveita o endpoint existente em vez de um cron paralelo pra cada uma):
 *
 * 1. Colaboradores em jornada sem atividade (Fase 10): dentro do horário
 *    configurado, fora de break, sem sessão HUMAN de cronômetro ativa há mais
 *    que a tolerância do Space. Ver Back_end/src/lib/tarefas/activity-monitor.ts.
 * 2. Meta semanal (Fase 9.2): progresso abaixo do ritmo, dia útil sem hora
 *    registrada, fim da semana de trabalho com saldo, meta concluída/
 *    excedida. Só se aplica a quem tem `weeklyTargetMinutes` configurado. Ver
 *    Back_end/src/lib/jornada/weeklyTargetMonitor.ts.
 * 3. Auto-pausa do cronômetro de Tarefas: encerra sessão HUMAN ativa que
 *    cruzou um break (`autoPause`) ou o fim do expediente (`autoCloseAtEnd`)
 *    — nunca inicia nem retoma cronômetro, isso continua 100% manual. Não é
 *    ponto/jornada do usuário. Ver Back_end/src/lib/tarefas/repository.ts
 *    (runTimerAutoPauseSweep).
 * 4. Lembrete de tarefas atrasadas (Space MyFamily): tarefa com `dueDate`
 *    vencido e status ainda ativo gera 1 notificação por dia (dedupKey por
 *    tarefa+dia). Ver Back_end/src/lib/tarefas/overdue-reminder.ts.
 *
 * Mesmo padrão de proteção dos demais crons (`x-cron-secret` = CRON_SECRET;
 * 503 sem o segredo configurado, 401 com o segredo errado/ausente). Acionar
 * periodicamente (ex.: a cada 1-5min — a auto-pausa fecha exatamente no
 * instante do break/fim de expediente cruzado, não no instante em que o
 * cron rodou, então uma frequência menor só atrasa a detecção, nunca conta
 * intervalo/pós-expediente como trabalhado). A tolerância por Space (1) e o
 * dedupKey por período (2) evitam alarme repetido numa varredura frequente.
 *
 * Nesta fase, "reminded"/"notificationsSent" só significam que a notificação
 * interna foi criada (Central de Notificações) — nenhum canal externo real
 * ainda (Telegram/e-mail/push ficam fora do escopo desta fase).
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { runActivityMonitorSweep } from "@backend/lib/tarefas/activity-monitor";
import { runWeeklyTargetMonitorSweep } from "@backend/lib/jornada/weeklyTargetMonitor";
import { runTimerAutoPauseSweep } from "@backend/lib/tarefas/repository";
import { runOverdueTaskReminderSweep } from "@backend/lib/tarefas/overdue-reminder";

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
    const timerAutoPause = await runTimerAutoPauseSweep();
    const overdueReminder = await runOverdueTaskReminderSweep();
    return NextResponse.json({
      ok: true,
      activity,
      weeklyTarget,
      timerAutoPause,
      overdueReminder,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
