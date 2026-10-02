/**
 * POST /api/whatsapp-webhooks/wa-sync — chamado pelo gateway (fire-and-
 * forget) a cada lote de contatos/conversas/mensagens novas ou alteradas.
 * NÃO é uma rota de usuário logado — quem chama é o próprio gateway
 * (server-to-server), protegido por segredo compartilhado (header
 * `x-wpp-sync-secret`).
 *
 * Grava no Postgres (ver src/lib/whatsapp/sync/repository.ts) — o espelho
 * durável que substitui o limite de 100 msgs/conversa do cache local do
 * gateway (gateway/src/store.ts). Também alimenta a camada de atendimento
 * (fila/status/ausência — ver src/lib/whatsapp/inbox/repository.ts), já que
 * este webhook é o único ponto por onde toda mensagem/chat passa.
 *
 * Sem WPP_SYNC_WEBHOOK_SECRET configurado o endpoint fica desligado (503) —
 * mesma cautela do /api/whatsapp-webhooks/flow-message.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import {
  RECENT_INBOUND_WINDOW_MS,
  touchInboxOnChat,
  touchInboxOnMessage,
} from "@/lib/whatsapp/inbox/repository";
import { ingestSyncBatch } from "@/lib/whatsapp/sync/repository";
import type { WaSyncBatch } from "@/lib/whatsapp/sync/types";
import type { WaMessage } from "@/lib/whatsapp/types";
import { isSpaceId } from "@/lib/spaces/config";
import { getWhatsAppProvider } from "@/lib/channels/registry";
import { resolveTenantIdForChannelAccount } from "@/lib/tenant/context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Mensagens recentes o bastante para serem tratadas como tráfego ao vivo. */
function liveMessages(messages: WaMessage[]): WaMessage[] {
  const cutoff = Date.now() - RECENT_INBOUND_WINDOW_MS;
  return messages.filter((m) => m.timestamp * 1000 >= cutoff);
}

export async function POST(req: NextRequest) {
  try {
    const secret = process.env.WPP_SYNC_WEBHOOK_SECRET;
    if (!secret) {
      return NextResponse.json(
        { error: "Sync desativado: WPP_SYNC_WEBHOOK_SECRET não configurado." },
        { status: 503 },
      );
    }
    const provided = req.headers.get("x-wpp-sync-secret");
    if (!provided || provided !== secret) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }

    const body = (await req.json().catch(() => null)) as WaSyncBatch | null;
    if (!body?.account) {
      return NextResponse.json(
        { error: "account obrigatório" },
        { status: 400 },
      );
    }

    await ingestSyncBatch({
      account: body.account,
      contacts: body.contacts ?? [],
      chats: body.chats ?? [],
      messages: body.messages ?? [],
      deletedChatJids: body.deletedChatJids ?? [],
      jidAliases: body.jidAliases ?? [],
    });

    // Fila de atendimento: garante a conversa (auto-assign) e avança status /
    // dispara ausência fora do horário comercial. Não depende do resultado do
    // sync acima — segue mesmo se o espaço não tiver fila configurada.
    if (isSpaceId(body.account)) {
      const space = body.account;
      for (const chat of body.chats ?? []) {
        await touchInboxOnChat(space, chat).catch(() => undefined);
      }
      // Só o tráfego ao vivo mexe na fila. O mesmo webhook também recebe
      // backfill de histórico (mensagens de meses atrás), e tratá-lo como
      // novidade reabria conversas já encerradas e jogava `lastInboundAt`
      // para trás — a fila do atendimento aparecia bagunçada depois de cada
      // reconexão.
      for (const message of liveMessages(body.messages ?? [])) {
        const away = await touchInboxOnMessage(space, message).catch(
          () => null,
        );
        if (away) {
          const tenantId = await resolveTenantIdForChannelAccount(away.account);
          const provider = await getWhatsAppProvider(away.account, tenantId);
          await provider
            .sendText({
              recipientId: away.jid,
              text: away.text,
              sender: { type: "away_message" },
            })
            .catch(() => undefined);
        }
      }
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
