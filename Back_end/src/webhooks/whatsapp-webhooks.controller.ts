/**
 * NestJS dos webhooks do WhatsApp (Fase 9).
 *
 * Controllers finos sobre `lib/whatsapp/flows/repository` (flow-message) e
 * `lib/whatsapp/sync/repository` (wa-sync). Rotas Next em
 * `api/whatsapp-webhooks/**` foram removidas na Fase 11.
 *
 * Todas públicas — quem chama é o gateway server-to-server, protegido por
 * segredo compartilhado (header).
 */

import { Body, Controller, Headers, HttpCode, Post } from "@nestjs/common";
import {
  BadRequestError,
  ServiceUnavailableError,
  UnauthorizedError,
} from "@backend/lib/api-errors";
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
import {
  RECENT_INBOUND_WINDOW_MS,
  releaseAwayReply,
  touchInboxOnChat,
  touchInboxOnMessage,
  type WaAwayReplyJob,
} from "@backend/lib/whatsapp/inbox/repository";
import { logWarn } from "@backend/lib/observability/logger";
import { ingestSyncBatch } from "@backend/lib/whatsapp/sync/repository";
import type { WaSyncBatch } from "@backend/lib/whatsapp/sync/types";
import type { WaMessage } from "@backend/lib/whatsapp/types";
import { isSpaceId } from "@backend/lib/spaces/config";
import { getWhatsAppProvider } from "@backend/lib/channels/registry";
import { resolveTenantIdForChannelAccount } from "@backend/lib/tenant/context";
import { Public } from "../platform/auth.guard";
import { secretMatches } from "@backend/lib/security/timing-safe";

/** Mensagens recentes o bastante para serem tratadas como tráfego ao vivo. */
function liveMessages(messages: WaMessage[]): WaMessage[] {
  const cutoff = Date.now() - RECENT_INBOUND_WINDOW_MS;
  return messages.filter((m) => m.timestamp * 1000 >= cutoff);
}

/**
 * Envia a mensagem de ausência. Efeito colateral: nunca derruba o sync, mas
 * também não some em silêncio — em falha libera o cooldown (a próxima
 * mensagem do cliente tenta de novo, em vez de esperar 12h) e registra no
 * log técnico.
 */
async function sendAwayReply(away: WaAwayReplyJob): Promise<void> {
  let tenantId: string | undefined;
  try {
    tenantId = await resolveTenantIdForChannelAccount(away.account);
    const provider = await getWhatsAppProvider(away.account, tenantId);
    await provider.sendText({
      recipientId: away.jid,
      text: away.text,
      sender: { type: "away_message" },
    });
  } catch (error) {
    await releaseAwayReply(away).catch(() => undefined);
    await logWarn({
      scope: "whatsapp.inbox",
      action: "away-message",
      message: "Falha ao enviar a mensagem de ausência — cooldown liberado",
      error,
      tenantId,
      space: away.account,
    });
  }
}

@Public()
@Controller("api/whatsapp-webhooks")
export class WhatsappWebhooksController {
  // ── POST /api/whatsapp-webhooks/flow-message ────────────────────────────

  @Post("flow-message")
  @HttpCode(200)
  async flowMessage(
    @Body() body: Record<string, unknown>,
    @Headers("x-wpp-flow-secret") provided?: string,
  ) {
    const secret = process.env.WPP_FLOW_WEBHOOK_SECRET;
    if (!secret) {
      throw new ServiceUnavailableError(
        "Fluxos desativados: WPP_FLOW_WEBHOOK_SECRET não configurado.",
      );
    }
    if (!secretMatches(provided, secret)) {
      throw new UnauthorizedError("Não autorizado.");
    }

    if (!body?.account || !body?.jid) {
      throw new BadRequestError("account e jid obrigatórios");
    }

    const job = await startInstanceIfNeeded(
      body.account as string,
      body.jid as string,
    );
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
        if (!(err instanceof GatewayError)) throw err;
        if (isSendPausedError(err)) {
          await cancelFlowInstanceOnPausedSend(job);
          return { ok: true, started: true, sendPaused: true };
        }
        await rescheduleFailedFlowStep(job);
        await logWarn({
          scope: "whatsapp.flows",
          action: "first-step-send",
          message: "1º passo do fluxo não enviado — nova tentativa agendada",
          error: err,
          space: job.account,
        });
        return { ok: true, started: true, sendError: err.message };
      }
    }

    return { ok: true, started: Boolean(job) };
  }

  // ── POST /api/whatsapp-webhooks/wa-sync ─────────────────────────────────

  @Post("wa-sync")
  @HttpCode(200)
  async waSync(
    @Body() body: WaSyncBatch | null,
    @Headers("x-wpp-sync-secret") provided?: string,
  ) {
    const secret = process.env.WPP_SYNC_WEBHOOK_SECRET;
    if (!secret) {
      throw new ServiceUnavailableError(
        "Sync desativado: WPP_SYNC_WEBHOOK_SECRET não configurado.",
      );
    }
    if (!secretMatches(provided, secret)) {
      throw new UnauthorizedError("Não autorizado.");
    }

    if (!body?.account) {
      throw new BadRequestError("account obrigatório");
    }

    await ingestSyncBatch({
      account: body.account,
      contacts: body.contacts ?? [],
      chats: body.chats ?? [],
      messages: body.messages ?? [],
      deletedChatJids: body.deletedChatJids ?? [],
    });

    if (isSpaceId(body.account)) {
      const space = body.account;
      for (const chat of body.chats ?? []) {
        await touchInboxOnChat(space, chat).catch(() => undefined);
      }
      for (const message of liveMessages(body.messages ?? [])) {
        const away = await touchInboxOnMessage(space, message).catch(
          () => null,
        );
        if (away) await sendAwayReply(away);
      }
    }

    return { ok: true };
  }
}
