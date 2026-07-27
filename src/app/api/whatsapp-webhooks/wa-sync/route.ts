/**
 * POST /api/whatsapp-webhooks/wa-sync — chamado pelo gateway (fire-and-
 * forget) a cada lote de contatos/conversas/mensagens novas ou alteradas.
 * NÃO é uma rota de usuário logado — quem chama é o próprio gateway
 * (server-to-server), protegido por segredo compartilhado (header
 * `x-wpp-sync-secret`).
 *
 * Grava no Postgres (ver src/lib/whatsapp/sync/repository.ts) — o espelho
 * durável que substitui o limite de 100 msgs/conversa do cache local do
 * gateway (gateway/src/store.ts).
 *
 * Sem WPP_SYNC_WEBHOOK_SECRET configurado o endpoint fica desligado (503) —
 * mesma cautela do /api/whatsapp-webhooks/flow-message.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { ingestSyncBatch } from "@/lib/whatsapp/sync/repository";
import type { WaSyncBatch } from "@/lib/whatsapp/sync/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
