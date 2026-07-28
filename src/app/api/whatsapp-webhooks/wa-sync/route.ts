/**
 * POST /api/whatsapp-webhooks/wa-sync — chamado pelo wpp-gateway para espelhar
 * contatos, conversas e mensagens no Postgres. Não depende de usuário logado;
 * é protegido por segredo server-to-server.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import {
  syncWhatsAppPayload,
  type WaSyncPayload,
} from "@/lib/whatsapp/sync-repository";
import { gwJson } from "@/lib/whatsapp/gateway";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const secret =
      process.env.WPP_SYNC_WEBHOOK_SECRET ?? process.env.WPP_GATEWAY_TOKEN;
    if (!secret) {
      return NextResponse.json(
        {
          error:
            "Sincronização de WhatsApp desativada: segredo não configurado.",
        },
        { status: 503 },
      );
    }
    const provided = req.headers.get("x-wpp-sync-secret");
    if (!provided || provided !== secret) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }

    const payload = (await req
      .json()
      .catch(() => null)) as WaSyncPayload | null;
    if (!payload || !payload.type || !payload.account) {
      return NextResponse.json(
        { error: "type e account obrigatórios." },
        { status: 400 },
      );
    }

    const result = await syncWhatsAppPayload(payload);
    for (const reply of result.awayReplies) {
      await gwJson(`/sessions/${reply.account}/send`, {
        method: "POST",
        body: JSON.stringify({ jid: reply.jid, text: reply.text }),
      }).catch(() => undefined);
    }
    return NextResponse.json({ ok: true, ...result, awayReplies: undefined });
  } catch (error) {
    return handleApiError(error);
  }
}
