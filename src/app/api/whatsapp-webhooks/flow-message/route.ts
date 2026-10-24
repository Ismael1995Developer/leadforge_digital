/**
 * POST /api/whatsapp-webhooks/flow-message — chamado pelo gateway (fire-and-
 * forget) sempre que uma mensagem ao vivo chega de alguém. NÃO é uma rota de
 * usuário logado — quem chama é o próprio gateway (server-to-server),
 * protegido por segredo compartilhado (header `x-wpp-flow-secret`).
 *
 * Se houver um fluxo ativo no espaço e a conversa ainda não tiver passado por
 * ele, inicia a instância e manda o primeiro passo agora mesmo.
 *
 * Sem WPP_FLOW_WEBHOOK_SECRET configurado o endpoint fica desligado (503) —
 * mesma cautela do /api/cron/retencao.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import {
  GatewayError,
  gwJson,
  isSendPausedError,
} from "@backend/lib/whatsapp/gateway";
import {
  cancelFlowInstanceOnPausedSend,
  rescheduleFailedFlowStep,
  startInstanceIfNeeded,
} from "@backend/lib/whatsapp/flows/repository";
import { logWarn } from "@backend/lib/observability/logger";
import type { WaMessage } from "@backend/lib/whatsapp/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const secret = process.env.WPP_FLOW_WEBHOOK_SECRET;
    if (!secret) {
      return NextResponse.json(
        {
          error: "Fluxos desativados: WPP_FLOW_WEBHOOK_SECRET não configurado.",
        },
        { status: 503 },
      );
    }
    const provided = req.headers.get("x-wpp-flow-secret");
    if (!provided || provided !== secret) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }

    const body = (await req.json().catch(() => ({}))) as {
      account?: string;
      jid?: string;
    };
    if (!body.account || !body.jid) {
      return NextResponse.json(
        { error: "account e jid obrigatórios" },
        { status: 400 },
      );
    }

    const job = await startInstanceIfNeeded(body.account, body.jid);
    if (job) {
      try {
        await gwJson<{ message: WaMessage }>(`/sessions/${job.account}/send`, {
          method: "POST",
          body: JSON.stringify({
            jid: job.jid,
            text: job.text,
            sender: { type: "flow", automationId: job.flowId },
          }),
        });
      } catch (err) {
        // A instância já foi criada — se o envio falhar agora (conta
        // desconectada etc.), não derruba o webhook; o gateway não deveria
        // ficar reenviando isso. O 1º passo volta para a instância e o cron
        // tenta de novo (antes ele se perdia).
        if (!(err instanceof GatewayError)) throw err;
        // Conta com o envio pausado: encerra o fluxo em vez de reagendar —
        // nada fica guardado para sair quando a pausa acabar.
        if (isSendPausedError(err)) {
          await cancelFlowInstanceOnPausedSend(job);
          return NextResponse.json({
            ok: true,
            started: true,
            sendPaused: true,
          });
        }
        await rescheduleFailedFlowStep(job);
        await logWarn({
          scope: "whatsapp.flows",
          action: "first-step-send",
          message: "1º passo do fluxo não enviado — nova tentativa agendada",
          error: err,
          space: job.account,
        });
        return NextResponse.json({
          ok: true,
          started: true,
          sendError: err.message,
        });
      }
    }

    return NextResponse.json({ ok: true, started: Boolean(job) });
  } catch (error) {
    return handleApiError(error);
  }
}
