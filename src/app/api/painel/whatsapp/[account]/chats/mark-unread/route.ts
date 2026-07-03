/** POST /api/painel/whatsapp/[account]/chats/mark-unread — marca uma conversa como não lida: { jid }. */

import type { NextRequest } from "next/server";
import { guardAndRun } from "@/lib/whatsapp/guard";
import { gwJson } from "@/lib/whatsapp/gateway";
import type { WaChat } from "@/lib/whatsapp/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ account: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  const { account } = await params;
  const body = (await req.json().catch(() => ({}))) as { jid?: string };
  return guardAndRun(account, ({ account }) =>
    gwJson<{ chat: WaChat }>(`/sessions/${account}/chats/mark-unread`, {
      method: "POST",
      body: JSON.stringify({ jid: body.jid }),
    }),
  );
}
