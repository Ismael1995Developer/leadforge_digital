/**
 * POST /api/cron/wa-flows — avança as instâncias de fluxo automático de
 * WhatsApp cujo `nextSendAt` já venceu, mandando o próximo passo. Protegido
 * por segredo: exige o header `x-cron-secret` igual a CRON_SECRET (mesmo
 * segredo/padrão do /api/cron/retencao). Acionar pelo N8N a cada poucos
 * minutos.
 *
 * Sem CRON_SECRET configurado o endpoint fica desligado (503).
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import {
  GatewayError,
  gwJson,
  isSendPausedError,
} from "@backend/lib/whatsapp/gateway";
import {
  advanceDueInstances,
  cancelFlowInstanceOnPausedSend,
  rescheduleFailedFlowStep,
} from "@backend/lib/whatsapp/flows/repository";
import { logWarn } from "@backend/lib/observability/logger";
import type { WaMessage } from "@backend/lib/whatsapp/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Pode avançar várias instâncias na mesma chamada.
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const secret = process.env.CRON_SECRET;
    if (!secret) {
      return NextResponse.json(
        { error: "Fluxos desativados: CRON_SECRET não configurado." },
        { status: 503 },
      );
    }
    const provided = req.headers.get("x-cron-secret");
    if (!provided || provided !== secret) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }

    const jobs = await advanceDueInstances();
    let sent = 0;
    let failed = 0;
    let paused = 0;
    let lastError: string | undefined;
    for (const job of jobs) {
      try {
        await gwJson<{ message: WaMessage }>(`/sessions/${job.account}/send`, {
          method: "POST",
          body: JSON.stringify({
            jid: job.jid,
            text: job.text,
            sender: { type: "flow", automationId: job.flowId },
          }),
        });
        sent++;
      } catch (err) {
        // Uma conta desconectada não deve travar o avanço das outras.
        if (!(err instanceof GatewayError)) throw err;
        // Conta com o envio pausado: encerra o fluxo — nada fica guardado
        // para sair sozinho quando a pausa acabar.
        if (isSendPausedError(err)) {
          await cancelFlowInstanceOnPausedSend(job);
          paused++;
          continue;
        }
        // O gateway respondeu com erro ou estava fora: o passo NÃO saiu.
        // Devolve o passo à instância para o próximo ciclo tentar de novo —
        // antes ele já estava marcado como enviado e se perdia.
        await rescheduleFailedFlowStep(job);
        failed++;
        lastError = err.message;
      }
    }
    if (failed > 0) {
      await logWarn({
        scope: "whatsapp.flows",
        action: "cron-send",
        message: `${failed} passo(s) de fluxo não enviados — nova tentativa agendada`,
        metadata: { sent, failed, lastError },
      });
    }
    if (paused > 0) {
      await logWarn({
        scope: "whatsapp.flows",
        action: "cron-send-paused",
        message: `${paused} fluxo(s) encerrado(s): envio pausado na conta`,
        metadata: { sent, paused },
      });
    }

    return NextResponse.json({
      ok: true,
      advanced: jobs.length,
      sent,
      failed,
      paused,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
